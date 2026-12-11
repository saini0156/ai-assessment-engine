import hashlib
import logging
import os
import re
import secrets
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any, Set

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

try:
    from google.oauth2 import id_token as google_id_token
    from google.auth.transport import requests as google_requests
    _GOOGLE_AUTH_AVAILABLE = True
except ImportError:
    _GOOGLE_AUTH_AVAILABLE = False

from app.config import settings
from app.database import get_db, Base, engine
from app.models.user import User
from app.models.schemas import UserRegisterRequest

# Argon2 Password Hasher
pwd_hasher = PasswordHasher()
security_bearer = HTTPBearer(auto_error=False)

# In-memory user cache for resilient local testing/mocking
_in_memory_users: Dict[str, Dict[str, Any]] = {}

# Token revocation blocklist (in production, use Redis with TTL)
_token_blocklist: Set[str] = set()
_blocklist_lock = threading.Lock()

# Common weak passwords (top 1000 from haveibeenpwned - abbreviated)
WEAK_PASSWORDS = {
    "password", "123456", "123456789", "12345678", "12345", "1234567",
    "password123", "admin", "admin123", "qwerty", "abc123", "letmein",
    "welcome", "monkey", "dragon", "master", "hello", "login", "princess",
    "qwertyuiop", "football", "baseball", "superman", "batman", "shadow",
    "michael", "jordan", "jennifer", "hunter", "cookie", "charlie", "andrew",
    "michelle", "love", "sunshine", "jessica", "asshole", "696969", "password1",
    "123123", "111111", "iloveyou", "1234", "1234567890", "000000",
    "passw0rd", "p@ssw0rd", "admin1234", "root", "toor", "test", "testing",
    "guest", "user", "demo", "demo123", "changeme", "changeme123"
}


def hash_password(password: str) -> str:
    """Hash password using modern Argon2id algorithm."""
    return pwd_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify plain password against hashed password."""
    if not hashed_password or not plain_password:
        return False
    try:
        return pwd_hasher.verify(hashed_password, plain_password)
    except VerifyMismatchError:
        # Backward compatibility with SHA-256 fallback
        if hashed_password == hashlib.sha256(plain_password.encode()).hexdigest():
            return True
        return False
    except Exception:
        return False


def validate_password_strength(password: str) -> tuple[bool, str]:
    """
    Validate password strength per NIST 800-63B guidelines.
    Returns (is_valid, error_message).
    """
    if not password:
        return False, "Password is required"
    
    if len(password) < 12:
        return False, "Password must be at least 12 characters long"
    
    if len(password) > 128:
        return False, "Password must not exceed 128 characters"
    
    # Check character diversity
    has_upper = bool(re.search(r'[A-Z]', password))
    has_lower = bool(re.search(r'[a-z]', password))
    has_digit = bool(re.search(r'\d', password))
    has_special = bool(re.search(r'[!@#$%^&*()_+\-=\[\]{};\':"\\|,.<>\/?`~]', password))
    
    missing = []
    if not has_upper:
        missing.append("uppercase letter")
    if not has_lower:
        missing.append("lowercase letter")
    if not has_digit:
        missing.append("number")
    if not has_special:
        missing.append("special character (!@#$%^&*...)")
    
    if missing:
        return False, f"Password must contain at least one: {', '.join(missing)}"
    
    # Check against common weak passwords
    if password.lower() in WEAK_PASSWORDS:
        return False, "This password is too common. Please choose a stronger password"
    
    # Check for sequential/repeated characters (4+ same chars in a row)
    if re.search(r'(.)\1{3,}', password):
        return False, "Password contains too many repeated characters"
    
    # Check for sequential characters (4+ in sequence) - only flag longer sequences
    sequential_patterns = [
        'abcd', 'bcde', 'cdef', 'defg', 'efgh', 'fghi', 'ghij', 'hijk', 'ijkl', 'jklm',
        'klmn', 'lmno', 'mnop', 'nopq', 'opqr', 'pqrs', 'qrst', 'rstu', 'stuv', 'tuvw',
        'uvwx', 'vwxy', 'wxyz',
        '0123', '1234', '2345', '3456', '4567', '5678', '6789'
    ]
    pw_lower = password.lower()
    for pattern in sequential_patterns:
        if pattern in pw_lower:
            return False, "Password contains sequential characters"
    
    return True, "Password meets strength requirements"


def revoke_token(token: str) -> None:
    """Add token to revocation blocklist."""
    payload = decode_access_token(token)
    if payload and payload.get("exp"):
        with _blocklist_lock:
            _token_blocklist.add(token)
        # In production with Redis:
        # redis.setex(f"revoked_token:{token}", ttl_remaining, "1")


def is_token_revoked(token: str) -> bool:
    """Check if token is in revocation blocklist."""
    with _blocklist_lock:
        return token in _token_blocklist


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    """Generate signed JWT access token with unique JTI for revocation support."""
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    
    # Add JWT ID (jti) for token revocation
    jti = secrets.token_urlsafe(16)
    
    to_encode.update({
        "exp": expire,
        "iat": datetime.now(timezone.utc),
        "jti": jti
    })
    
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> Optional[dict]:
    """Decode and validate JWT access token."""
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM]
        )
        # Check token revocation
        if is_token_revoked(token):
            logger.warning("Revoked token used: jti=%s", payload.get("jti"))
            return None
        return payload
    except jwt.ExpiredSignatureError:
        return None
    except jwt.InvalidTokenError:
        return None
    except Exception:
        return None


def get_user_by_email(db: Session, email: str) -> Optional[User]:
    """Retrieve user by email from database, with in-memory fallback."""
    clean_email = email.strip().lower()
    try:
        user = db.query(User).filter(User.email == clean_email).first()
        if user:
            return user
    except Exception as exc:
        logger.warning("Database lookup failed in get_user_by_email for %s: %s", clean_email, exc)
        try:
            db.rollback()
        except Exception:
            pass
    
    # Check in-memory store
    if clean_email in _in_memory_users:
        u_data = _in_memory_users[clean_email]
        mock_user = User(
            id=u_data["id"],
            full_name=u_data["full_name"],
            email=u_data["email"],
            hashed_password=u_data["hashed_password"],
            role=u_data["role"],
            is_active=u_data["is_active"],
            created_at=u_data["created_at"],
        )
        return mock_user
    return None


def get_user_by_id(db: Session, user_id: str) -> Optional[User]:
    """Retrieve user by ID from database, with in-memory fallback."""
    try:
        user = db.query(User).filter(User.id == user_id).first()
        if user:
            return user
    except Exception:
        pass
    
    for u_data in _in_memory_users.values():
        if u_data["id"] == user_id:
            return User(
                id=u_data["id"],
                full_name=u_data["full_name"],
                email=u_data["email"],
                hashed_password=u_data["hashed_password"],
                role=u_data["role"],
                is_active=u_data["is_active"],
                created_at=u_data["created_at"],
            )
    return None


def create_user(
    db: Session,
    req: UserRegisterRequest,
    allow_privileged_role: bool = False,
) -> User:
    """Create a new user with hashed password. Public callers are always restricted to 'student'."""
    # Validate password strength
    is_valid, error_msg = validate_password_strength(req.password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Password validation failed: {error_msg}"
        )
    
    clean_email = req.email.strip().lower()
    clean_role = "admin" if (allow_privileged_role and req.role == "admin") else "student"
    hashed = hash_password(req.password)
    user_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)

    new_user = User(
        id=user_id,
        full_name=req.full_name.strip(),
        email=clean_email,
        hashed_password=hashed,
        role=clean_role,
        is_active=True,
        created_at=now,
    )

    try:
        db.add(new_user)
        db.commit()
        db.refresh(new_user)
    except Exception:
        db.rollback()
        # Save to in-memory fallback store
        _in_memory_users[clean_email] = {
            "id": user_id,
            "full_name": req.full_name.strip(),
            "email": clean_email,
            "hashed_password": hashed,
            "role": clean_role,
            "is_active": True,
            "created_at": now,
        }
    
    # Send welcome email (non-blocking)
    try:
        from app.services.email_service import send_welcome_email
        send_welcome_email(new_user.email, new_user.full_name)
    except Exception as e:
        logger.warning(f"Welcome email failed for {new_user.email}: {e}")
    
    return new_user


def seed_default_users(db: Session):
    """Seed default accounts only when explicitly enabled via SEED_DEFAULT_USERS or TESTING."""
    seed_enabled = os.getenv("SEED_DEFAULT_USERS", "").lower() in ("1", "true", "yes")
    is_testing = os.getenv("TESTING", "").lower() in ("1", "true", "yes")
    if not (seed_enabled or is_testing):
        return

    admin_email = (os.getenv("DEFAULT_ADMIN_EMAIL") or "admin@quizpro.ai").strip().lower()
    admin_pass = os.getenv("DEFAULT_ADMIN_PASSWORD") or "admin123"
    defaults = [
        ("Admin User", admin_email, admin_pass, "admin"),
        ("Student Demo", "student@quizpro.ai", "student123", "student"),
    ]
    for full_name, email, password, role in defaults:
        if not get_user_by_email(db, email):
            try:
                create_user(
                    db,
                    UserRegisterRequest(
                        full_name=full_name,
                        email=email,
                        password=password,
                        role=role,
                    ),
                    allow_privileged_role=(role == "admin"),
                )
            except Exception:
                pass


def authenticate_user(db: Session, email: str, password: str) -> Optional[User]:
    """Verify email and password, returning active user if valid."""
    user = get_user_by_email(db, email)
    if not user or not user.is_active:
        return None
    if not verify_password(password, user.hashed_password):
        return None
    return user


def verify_google_id_token(credential: str) -> dict:
    """
    Cryptographically verify Google ID Token (JWT) issued by Google Identity Services.
    Validates token signature with Google certificates, audience, issuer, and expiration.
    """
    clean_cred = credential.strip()

    # Mock / Testing token hook strictly limited to automated tests
    if os.getenv("TESTING", "").lower() in ("1", "true", "yes") and clean_cred.startswith("mock_google_"):
        tag = clean_cred.replace("mock_google_", "").strip() or "test"
        return {
            "sub": f"mock_google_sub_{tag}",
            "email": f"google_{tag}@gmail.com",
            "name": f"Google User {tag.capitalize()}",
            "picture": "https://lh3.googleusercontent.com/mock",
            "email_verified": True
        }

    if not _GOOGLE_AUTH_AVAILABLE:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Google auth library is not available on server."
        )

    try:
        client_id = settings.GOOGLE_CLIENT_ID.strip() if settings.GOOGLE_CLIENT_ID else None
        id_info = google_id_token.verify_oauth2_token(
            clean_cred,
            google_requests.Request(),
            audience=client_id
        )

        issuer = id_info.get("iss", "")
        if issuer not in ["accounts.google.com", "https://accounts.google.com"]:
            raise ValueError(f"Invalid token issuer: '{issuer}'.")

        return id_info
    except ValueError as ve:
        logger.warning(f"Invalid Google ID token: {ve}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid Google token: {str(ve)}",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except Exception as e:
        logger.error(f"Google token verification error: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google authentication failed. Token may be expired or malformed.",
            headers={"WWW-Authenticate": "Bearer"},
        )


def get_or_create_google_user(db: Session, google_info: dict) -> User:
    """
    Look up user by verified Google email.
    If existing: returns user (logs them in).
    If new: provisions student account with role 'student' and secure random placeholder hash.
    """
    email = google_info.get("email", "").strip().lower()
    if not email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Google account did not return a valid email address."
        )

    user = get_user_by_email(db, email)
    if user:
        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="User account is deactivated. Please contact an administrator."
            )
        picture = google_info.get("picture")
        if picture and not getattr(user, "avatar_url", None):
            try:
                user.avatar_url = str(picture)[:2048]
                db.commit()
                db.refresh(user)
            except Exception:
                db.rollback()
        return user

    full_name = google_info.get("name") or google_info.get("given_name") or email.split("@")[0].capitalize()
    picture = google_info.get("picture")
    random_password = secrets.token_urlsafe(32)
    hashed = hash_password(random_password)
    user_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc)

    new_user = User(
        id=user_id,
        full_name=full_name.strip(),
        email=email,
        hashed_password=hashed,
        role="student",
        is_active=True,
        avatar_url=str(picture)[:2048] if picture else None,
        created_at=now,
    )

    try:
        db.add(new_user)
        db.commit()
        db.refresh(new_user)
    except Exception:
        db.rollback()
        _in_memory_users[email] = {
            "id": user_id,
            "full_name": full_name.strip(),
            "email": email,
            "hashed_password": hashed,
            "role": "student",
            "is_active": True,
            "created_at": now,
        }

    return new_user


async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
    db: Session = Depends(get_db)
) -> User:
    """Dependency: Extract current authenticated user from Bearer JWT token."""
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate authentication credentials. Please sign in.",
        headers={"WWW-Authenticate": "Bearer"},
    )
    
    if not credentials or not credentials.credentials:
        raise credentials_exception
    
    token = credentials.credentials
    payload = decode_access_token(token)
    if not payload:
        raise credentials_exception
    
    user_id: Optional[str] = payload.get("sub")
    if not user_id:
        raise credentials_exception
    
    user = get_user_by_id(db, user_id)
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is inactive or not found.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


async def get_optional_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
    db: Session = Depends(get_db)
) -> Optional[User]:
    """Dependency: Extract authenticated user if Bearer JWT token present, else return None."""
    if not credentials or not credentials.credentials:
        return None
    token = credentials.credentials
    payload = decode_access_token(token)
    if not payload:
        return None
    user_id = payload.get("sub")
    if not user_id:
        return None
    user = get_user_by_id(db, user_id)
    if not user or not user.is_active:
        return None
    return user


async def get_current_admin(
    current_user: User = Depends(get_current_user)
) -> User:
    """Dependency: Restrict endpoint to admin users only."""
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Admin role required for this action."
        )
    return current_user


async def get_current_user_manager(
    current_user: User = Depends(get_current_user)
) -> User:
    """Dependency: Restrict endpoint to admin or user_manager users only."""
    if current_user.role not in ("admin", "user_manager"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Admin or User Manager role required for this action."
        )
    return current_user


# =========================================================================
# PASSWORD RESET FUNCTIONS
# =========================================================================

PASSWORD_RESET_TOKEN_EXPIRY_HOURS = 1


def generate_password_reset_token() -> str:
    """Generate a secure password reset token."""
    return secrets.token_urlsafe(32)


def _hash_reset_token(token: str) -> str:
    """Hash a password reset token with SHA-256 before database storage/lookup."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_password_reset_token(db: Session, user: User) -> str:
    """Generate and store a hashed password reset token for a user, returning the raw token."""
    token = generate_password_reset_token()
    expires_at = datetime.now(timezone.utc) + timedelta(hours=PASSWORD_RESET_TOKEN_EXPIRY_HOURS)

    user.password_reset_token = _hash_reset_token(token)
    user.password_reset_expires = expires_at

    try:
        db.commit()
        db.refresh(user)
    except Exception:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to generate password reset token."
        )

    return token


def verify_password_reset_token(db: Session, token: str) -> Optional[User]:
    """Verify a password reset token and return the associated user if valid."""
    if not token:
        return None

    try:
        token_hash = _hash_reset_token(token)
        user = db.query(User).filter(User.password_reset_token == token_hash).first()
        if not user:
            return None

        if not user.password_reset_expires:
            return None

        expires_at = user.password_reset_expires
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        if datetime.now(timezone.utc) > expires_at:
            # Token expired, clear it
            user.password_reset_token = None
            user.password_reset_expires = None
            db.commit()
            return None

        if not user.is_active:
            return None

        return user
    except Exception:
        return None


def clear_password_reset_token(db: Session, user: User) -> None:
    """Clear the password reset token after successful reset."""
    user.password_reset_token = None
    user.password_reset_expires = None
    try:
        db.commit()
    except Exception:
        db.rollback()


def request_password_reset(db: Session, email: str) -> bool:
    """
    Request a password reset for a user by email.
    Always returns True to prevent email enumeration attacks.
    """
    user = get_user_by_email(db, email)
    if not user:
        # Don't reveal if email exists or not
        logger.info("Password reset skipped (email not registered or DB lookup unavailable): %s", email)
        return True

    if not user.is_active:
        logger.info("Password reset skipped (inactive account): %s", user.email)
        return True
    
    try:
        token = create_password_reset_token(db, user)
        # Send password reset email
        from app.services.email_service import send_password_reset_email
        if send_password_reset_email(user.email, token):
            logger.info(f"Password reset email sent to: {user.email}")
        else:
            logger.warning(f"Password reset email delivery failed for: {user.email}")
        return True
    except Exception as e:
        logger.error(f"Failed to generate password reset token for {email}: {e}")
        return True  # Still return True to prevent enumeration


def reset_password_with_token(db: Session, token: str, new_password: str) -> bool:
    """
    Reset user password using a valid reset token.
    Returns True if successful, False if token invalid/expired.
    """
    # Validate password strength
    is_valid, error_msg = validate_password_strength(new_password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Password validation failed: {error_msg}"
        )
    
    user = verify_password_reset_token(db, token)
    if not user:
        return False
    
    # Hash and update password
    user.hashed_password = hash_password(new_password)
    
    # Clear the reset token
    clear_password_reset_token(db, user)
    
    # Revoke all existing tokens (force re-login)
    # Note: In production, you'd revoke all refresh tokens here
    
    logger.info(f"Password reset successful for user: {user.email}")
    return True


def _send_admin_reset_notification_safe(to_email: str, new_password: str, actor_name: str) -> None:
    """Send password reset notification email without rolling back an already committed reset."""
    try:
        from app.services.email_service import send_admin_password_reset_email
        if not send_admin_password_reset_email(to_email, new_password, actor_name):
            logger.warning(f"Admin password reset email delivery failed for: {to_email}")
    except Exception as exc:
        logger.warning(f"Admin password reset email error for {to_email}: {exc}")


def admin_reset_password(db: Session, target_user_id: str, new_password: str, admin_user: User) -> bool:
    """
    Admin resets another user's password.
    Returns True if successful.
    """
    # Validate password strength
    is_valid, error_msg = validate_password_strength(new_password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Password validation failed: {error_msg}"
        )
    
    # Prevent admin from changing their own password via this endpoint
    if admin_user.id == target_user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Use the regular password change endpoint for your own password."
        )
    
    user = get_user_by_id(db, target_user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found."
        )
    
    # Hash and update password
    user.hashed_password = hash_password(new_password)
    
    # Clear any existing reset tokens
    user.password_reset_token = None
    user.password_reset_expires = None
    
    try:
        db.commit()
        db.refresh(user)
        logger.info(f"Admin {admin_user.email} reset password for user: {user.email}")
    except Exception as e:
        db.rollback()
        logger.error(f"Admin password reset failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reset password."
        )

    _send_admin_reset_notification_safe(user.email, new_password, admin_user.full_name or admin_user.email)
    return True


def manager_set_password(db: Session, target_user_id: str, new_password: str, manager_user: User) -> bool:
    """
    User Manager sets a student's password.
    Only works on student accounts.
    """
    # Validate password strength
    is_valid, error_msg = validate_password_strength(new_password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Password validation failed: {error_msg}"
        )
    
    user = get_user_by_id(db, target_user_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found."
        )
    
    # Managers can only set passwords for students
    if user.role != "student":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User Managers can only set passwords for students."
        )
    
    # Hash and update password
    user.hashed_password = hash_password(new_password)
    
    # Clear any existing reset tokens
    user.password_reset_token = None
    user.password_reset_expires = None
    
    try:
        db.commit()
        db.refresh(user)
        logger.info(f"Manager {manager_user.email} set password for student: {user.email}")
    except Exception as e:
        db.rollback()
        logger.error(f"Manager set password failed: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to set password."
        )

    _send_admin_reset_notification_safe(user.email, new_password, manager_user.full_name or manager_user.email)
    return True


def update_own_profile(db: Session, user: User, payload: Any) -> User:
    """Update editable self-profile fields on the authenticated user."""
    fields = payload.model_fields_set
    changed = False

    if "full_name" in fields or "name" in fields:
        new_name = payload.full_name or payload.name
        if new_name:
            user.full_name = new_name.strip()
            changed = True

    for attr in ("avatar_url", "phone", "bio", "preferred_language"):
        if attr in fields:
            setattr(user, attr, getattr(payload, attr))
            changed = True

    if changed:
        user.updated_at = datetime.now(timezone.utc)
        try:
            db.commit()
            db.refresh(user)
        except Exception as exc:
            db.rollback()
            logger.error("Failed to update profile for %s: %s", user.email, exc)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to update profile.",
            )
    return user


def change_own_password(
    db: Session,
    user: User,
    current_password: str,
    new_password: str,
    confirm_password: str,
) -> None:
    """Verify current password, enforce strength policy, and update password."""
    if new_password != confirm_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New passwords do not match.",
        )

    if not verify_password(current_password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    is_valid, error_msg = validate_password_strength(new_password)
    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Password validation failed: {error_msg}",
        )

    user.hashed_password = hash_password(new_password)
    user.password_reset_token = None
    user.password_reset_expires = None
    user.updated_at = datetime.now(timezone.utc)
    try:
        db.commit()
        db.refresh(user)
    except Exception as exc:
        db.rollback()
        logger.error("Failed to change password for %s: %s", user.email, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update password.",
        )


def request_email_change(
    db: Session,
    user: User,
    new_email: str,
    current_password: Optional[str] = None,
) -> str:
    """Initiate a verified email-address change for an authenticated user."""
    clean_new_email = new_email.strip().lower()
    if clean_new_email == user.email.strip().lower():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New email must be different from your current email.",
        )

    if current_password is not None and not verify_password(current_password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    existing = get_user_by_email(db, clean_new_email)
    if existing and existing.id != user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists.",
        )

    raw_token = generate_password_reset_token()
    user.pending_email = clean_new_email
    user.email_change_token = _hash_reset_token(raw_token)
    user.email_change_expires = datetime.now(timezone.utc) + timedelta(hours=PASSWORD_RESET_TOKEN_EXPIRY_HOURS)
    user.updated_at = datetime.now(timezone.utc)

    try:
        db.commit()
        db.refresh(user)
    except Exception as exc:
        db.rollback()
        logger.error("Failed to initiate email change for %s: %s", user.email, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to initiate email change.",
        )

    from app.services.email_service import send_email_change_verification_email
    if not send_email_change_verification_email(clean_new_email, raw_token, user.full_name):
        logger.warning("Email-change verification delivery failed for: %s", clean_new_email)

    return clean_new_email


def confirm_email_change(db: Session, user: User, token: str) -> User:
    """Complete a pending email-address change using a valid verification token."""
    if not token or not user.email_change_token or not user.pending_email or not user.email_change_expires:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or missing email change verification request.",
        )

    expires_at = user.email_change_expires
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)

    if datetime.now(timezone.utc) > expires_at:
        user.pending_email = None
        user.email_change_token = None
        user.email_change_expires = None
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email verification token has expired. Please request a new one.",
        )

    if not secrets.compare_digest(_hash_reset_token(token), user.email_change_token):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid email verification token.",
        )

    existing = get_user_by_email(db, user.pending_email)
    if existing and existing.id != user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This email address is already registered to another account.",
        )

    user.email = user.pending_email
    user.pending_email = None
    user.email_change_token = None
    user.email_change_expires = None
    user.updated_at = datetime.now(timezone.utc)
    try:
        db.commit()
        db.refresh(user)
    except Exception as exc:
        db.rollback()
        logger.error("Failed to confirm email change for %s: %s", user.id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update email address.",
        )
    return user
