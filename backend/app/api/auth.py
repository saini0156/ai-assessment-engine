from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.models.schemas import (
    UserRegisterRequest,
    UserLoginRequest,
    GoogleLoginRequest,
    AuthTokenResponse,
    UserProfileResponse,
    UserResponse,
    AuthLogoutResponse
)
from app.models.user import User
from app.services.auth_service import (
    get_user_by_email,
    create_user,
    authenticate_user,
    create_access_token,
    get_current_user,
    verify_google_id_token,
    get_or_create_google_user,
    revoke_token
)

router = APIRouter(prefix="/auth", tags=["Authentication"])
auth_rate_limiter = SlidingWindowRateLimiter(namespace="auth_login", window_seconds=60.0)


@router.post(
    "/signup",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new student or admin account"
)
def signup(
    payload: UserRegisterRequest,
    db: Session = Depends(get_db)
):
    """
    Register a new user account with secure password hashing.
    Returns a signed JWT access token and user profile for immediate login.
    """
    existing_user = get_user_by_email(db, payload.email)
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists. Please sign in instead."
        )

    user = create_user(db, payload)

    token_data = {
        "sub": user.id,
        "email": user.email,
        "role": user.role
    }
    access_token = create_access_token(token_data)

    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserResponse(
            id=user.id,
            full_name=user.full_name,
            email=user.email,
            role=user.role,
            is_active=user.is_active,
            created_at=str(user.created_at) if user.created_at else None
        )
    )


@router.post(
    "/login",
    response_model=AuthTokenResponse,
    summary="Sign in with email and password"
)
def login(
    payload: UserLoginRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Authenticate user with email and password.
    Returns a signed JWT token and user profile.
    """
    client_ip = request.client.host if request.client else "unknown"
    auth_rate_limiter.check(
        f"{client_ip}:{payload.email.strip().lower()}",
        settings.AUTH_LOGIN_RATE_LIMIT_PER_MIN,
        "Too many login attempts. Please wait a minute and try again.",
    )
    user = authenticate_user(db, payload.email, payload.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password. Please check your credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_data = {
        "sub": user.id,
        "email": user.email,
        "role": user.role
    }
    access_token = create_access_token(token_data)

    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserResponse(
            id=user.id,
            full_name=user.full_name,
            email=user.email,
            role=user.role,
            is_active=user.is_active,
            created_at=str(user.created_at) if user.created_at else None
        )
    )


@router.post(
    "/google",
    response_model=AuthTokenResponse,
    summary="Sign in or sign up with Google Identity Services"
)
def google_login(
    payload: GoogleLoginRequest,
    db: Session = Depends(get_db)
):
    """
    Authenticate or register a user using Google Identity Services ID Token (credential).
    - Cryptographically validates token signature with Google.
    - If user exists by email, signs them in.
    - If user does not exist, registers a new student account automatically.
    - Returns standard JWT access_token and user profile with role.
    """
    google_info = verify_google_id_token(payload.credential)
    user = get_or_create_google_user(db, google_info)

    token_data = {
        "sub": user.id,
        "email": user.email,
        "role": user.role
    }
    access_token = create_access_token(token_data)

    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserResponse(
            id=user.id,
            full_name=user.full_name,
            email=user.email,
            role=user.role,
            is_active=user.is_active,
            created_at=str(user.created_at) if user.created_at else None
        )
    )


@router.get(
    "/me",
    response_model=UserProfileResponse,
    summary="Hydrate current authenticated user session"
)
def get_me(
    current_user: User = Depends(get_current_user)
):
    """
    Retrieve current authenticated user profile using Bearer JWT.
    Used by frontend on page refresh to verify active session.
    """
    return UserProfileResponse(
        status="success",
        user=UserResponse(
            id=current_user.id,
            full_name=current_user.full_name,
            email=current_user.email,
            role=current_user.role,
            is_active=current_user.is_active,
            created_at=str(current_user.created_at) if current_user.created_at else None
        )
    )


@router.post(
    "/logout",
    response_model=AuthLogoutResponse,
    summary="Sign out user session"
)
async def logout(
    request: Request,
    current_user: User = Depends(get_current_user)
):
    """
    Sign out user - revokes the current JWT token server-side.
    Instructs frontend client to clear token from localStorage or cookies.
    """
    # Extract token from Authorization header
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header[7:]  # Remove "Bearer "
        revoke_token(token)
    
    return AuthLogoutResponse(
        status="success",
        message="Logged out successfully"
    )
