import json
import re
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session
from pydantic import BaseModel, Field, field_validator
from typing import Optional

from app.config import settings
from app.database import get_db
from app.models.audit_log import AuditLog, AuditAction
from app.services.rate_limiter import SlidingWindowRateLimiter
from app.models.schemas import (
    UserRegisterRequest,
    UserLoginRequest,
    GoogleLoginRequest,
    AuthTokenResponse,
    UserProfileResponse,
    UserProfileUpdateRequest,
    DeleteAccountRequest,
    ChangePasswordRequest,
    EmailChangeRequest,
    EmailChangeConfirmRequest,
    UserResponse,
    AuthLogoutResponse
)
from app.models.user import User
from app.services.auth_service import (
    get_user_by_email,
    create_user,
    authenticate_user,
    verify_password,
    create_access_token,
    get_current_user,
    verify_google_id_token,
    get_or_create_google_user,
    revoke_token,
    request_password_reset,
    reset_password_with_token,
    admin_reset_password,
    manager_set_password,
    update_own_profile,
    change_own_password,
    request_email_change,
    confirm_email_change,
    get_current_admin,
    get_current_user_manager,
    get_trusted_client_ip,
    invalidate_user_tokens,
)

router = APIRouter(prefix="/auth", tags=["Authentication"])
auth_rate_limiter = SlidingWindowRateLimiter(namespace="auth_login", window_seconds=60.0)
forgot_password_rate_limiter = SlidingWindowRateLimiter(namespace="auth_forgot_password", window_seconds=60.0)


# =========================================================================
# PASSWORD RESET SCHEMAS
# =========================================================================

_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255, description="User's email address")

    @field_validator("email")
    @classmethod
    def validate_and_normalize_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not _EMAIL_PATTERN.match(cleaned):
            raise ValueError("Invalid email address format.")
        return cleaned


class ForgotPasswordResponse(BaseModel):
    status: str = "success"
    message: str = "If the email exists, a password reset link has been sent."


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=1, description="Password reset token from email")
    password: str = Field(..., min_length=12, max_length=128, description="New password")
    confirm_password: str = Field(..., min_length=12, max_length=128, description="Confirm new password")


class ResetPasswordResponse(BaseModel):
    status: str = "success"
    message: str = "Password has been reset successfully. Please log in with your new password."


class AdminResetPasswordRequest(BaseModel):
    password: str = Field(..., min_length=12, max_length=128, description="New password for the user")


class AdminResetPasswordResponse(BaseModel):
    status: str = "success"
    message: str = "Password has been reset successfully by admin."


class ManagerSetPasswordRequest(BaseModel):
    password: str = Field(..., min_length=12, max_length=128, description="New password for the student")


class ManagerSetPasswordResponse(BaseModel):
    status: str = "success"
    message: str = "Password has been set successfully for the student."


class EmailChangeInitiateResponse(BaseModel):
    status: str = "success"
    message: str
    pending_email: str


def _user_to_response(user: User) -> UserResponse:
    """Serialize a User ORM object into UserResponse consistently."""
    return UserResponse(
        id=user.id,
        full_name=user.full_name,
        name=user.full_name,
        email=user.email,
        role=user.role,
        is_active=user.is_active,
        avatar_url=getattr(user, "avatar_url", None),
        phone=getattr(user, "phone", None),
        bio=getattr(user, "bio", None),
        preferred_language=getattr(user, "preferred_language", None),
        created_at=str(user.created_at) if user.created_at else None,
        updated_at=str(user.updated_at) if getattr(user, "updated_at", None) else None,
    )


@router.post(
    "/signup",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new student account"
)
def signup(
    payload: UserRegisterRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Register a new student account with secure Argon2id password hashing.
    Returns a signed JWT access token and user profile for immediate login.
    """
    client_ip = get_trusted_client_ip(request)
    auth_rate_limiter.check(
        f"signup:{client_ip}",
        settings.AUTH_SIGNUP_RATE_LIMIT_PER_MIN,
        "Too many signup attempts. Please wait a minute and try again.",
    )
    existing_user = get_user_by_email(db, payload.email)
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists. Please sign in instead."
        )

    ref_code = (getattr(payload, "referral_code", None) or "").strip()
    if ref_code:
        from app.services.referral_service import validate_referral_code
        validate_referral_code(db, ref_code)

    user = create_user(db, payload)
    if ref_code:
        from app.services.referral_service import apply_referral_for_user
        apply_referral_for_user(db, user.id, ref_code, is_new_user=True)

    token_data = {
        "sub": user.id,
        "email": user.email,
        "role": user.role
    }
    access_token = create_access_token(token_data)

    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=_user_to_response(user),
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
    client_ip = get_trusted_client_ip(request)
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
        user=_user_to_response(user),
    )


@router.post(
    "/google",
    response_model=AuthTokenResponse,
    summary="Sign in or sign up with Google Identity Services"
)
def google_login(
    payload: GoogleLoginRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Authenticate or register a user using Google Identity Services ID Token (credential).
    - Cryptographically validates token signature with Google.
    - If user exists by email, signs them in.
    - If user does not exist, registers a new student account automatically.
    - Returns standard JWT access_token and user profile with role.
    """
    client_ip = get_trusted_client_ip(request)
    auth_rate_limiter.check(
        f"google:{client_ip}",
        settings.AUTH_LOGIN_RATE_LIMIT_PER_MIN,
        "Too many Google sign-in attempts. Please wait a minute and try again.",
    )
    google_info = verify_google_id_token(payload.credential)
    google_email = (google_info.get("email") or "").strip().lower()
    existed_before = bool(google_email and get_user_by_email(db, google_email) is not None)
    user = get_or_create_google_user(db, google_info)

    ref_code = (getattr(payload, "referral_code", None) or "").strip()
    if ref_code and not existed_before:
        from app.services.referral_service import apply_referral_for_user
        try:
            apply_referral_for_user(db, user.id, ref_code, is_new_user=True)
        except HTTPException:
            pass

    token_data = {
        "sub": user.id,
        "email": user.email,
        "role": user.role
    }
    access_token = create_access_token(token_data)

    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=_user_to_response(user),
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
        user=_user_to_response(current_user),
    )


@router.patch(
    "/me",
    response_model=UserProfileResponse,
    summary="Update current user's profile"
)
@router.put(
    "/me",
    response_model=UserProfileResponse,
    include_in_schema=False,
)
def update_me(
    payload: UserProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Allow an authenticated user to update their name, avatar, phone, bio, and quiz language."""
    updated = update_own_profile(db, current_user, payload)
    return UserProfileResponse(
        status="success",
        user=_user_to_response(updated),
    )


@router.post(
    "/change-password",
    summary="Change current authenticated user's password"
)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Verify current password and update to a new strong password."""
    auth_rate_limiter.check(
        f"pwchange:{current_user.id}:{get_trusted_client_ip(request)}",
        5,
        "Too many password change attempts. Please wait a minute and try again.",
    )
    change_own_password(
        db,
        current_user,
        payload.current_password,
        payload.new_password,
        payload.confirm_password,
    )
    return {"status": "success", "message": "Password updated successfully."}


@router.post(
    "/me/email-change",
    response_model=EmailChangeInitiateResponse,
    summary="Request verified email address change"
)
def initiate_email_change(
    payload: EmailChangeRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Send a verification link/token to the user's new email address before updating."""
    forgot_password_rate_limiter.check(
        f"emailchange:{current_user.id}:{get_trusted_client_ip(request)}",
        settings.FORGOT_PASSWORD_RATE_LIMIT_PER_MIN,
        "Too many email change requests. Please wait a minute and try again.",
    )
    pending = request_email_change(
        db,
        current_user,
        payload.new_email,
        payload.current_password,
    )
    return EmailChangeInitiateResponse(
        status="success",
        message=f"Verification email sent to {pending}.",
        pending_email=pending,
    )


@router.post(
    "/me/confirm-email-change",
    response_model=UserProfileResponse,
    summary="Confirm verified email address change"
)
def complete_email_change(
    payload: EmailChangeConfirmRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Confirm pending email change using the verification token sent to the new address."""
    forgot_password_rate_limiter.check(
        f"emailconfirm:{current_user.id}:{get_trusted_client_ip(request)}",
        settings.FORGOT_PASSWORD_RATE_LIMIT_PER_MIN,
        "Too many email confirmation attempts. Please wait a minute and try again.",
    )
    updated = confirm_email_change(db, current_user, payload.token)
    return UserProfileResponse(
        status="success",
        user=_user_to_response(updated),
    )


@router.get(
    "/me/export",
    summary="Export all personal data for the authenticated user (GDPR)"
)
def export_my_data(
    download: bool = Query(default=False, description="Set true to include JSON file download header"),
    current_user: User = Depends(get_current_user),
):
    """GDPR Right of Access / Portability: return profile, insights, quiz history, and feedback without secrets."""
    from app.services.db_service import db_service

    payload = db_service.export_user_data(current_user.id)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User account not found.",
        )
    if download:
        return JSONResponse(
            content=payload,
            headers={"Content-Disposition": 'attachment; filename="kpnexora-my-data.json"'},
        )
    return payload


@router.delete(
    "/me",
    summary="Permanently delete the authenticated user's account and personal data (GDPR)"
)
def delete_my_account(
    request: Request,
    payload: Optional[DeleteAccountRequest] = Body(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """GDPR Right to Erasure: verify optional confirmation/password, erase personal records, and revoke token."""
    from app.services.db_service import db_service

    if payload is not None:
        if payload.confirm_text is not None and payload.confirm_text.strip().upper() != "DELETE":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="confirm_text must be 'DELETE'.",
            )
        if payload.password is not None:
            if not verify_password(payload.password, current_user.hashed_password):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Incorrect password.",
                )

    deleted_user_id = str(current_user.id)
    deleted_info = db_service.delete_user_self(deleted_user_id)

    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        revoke_token(auth_header[7:], db=db)

    try:
        db.add(AuditLog(
            actor_id=deleted_user_id,
            action=AuditAction.USER_DELETE,
            target_id=deleted_user_id,
            old_value=json.dumps({"role": deleted_info.get("role")}),
            new_value="self_deleted",
            ip_address=get_trusted_client_ip(request),
            user_agent=request.headers.get("user-agent"),
        ))
        db.commit()
    except Exception:
        db.rollback()

    return {
        "status": "success",
        "message": "Your account and personal data have been permanently deleted.",
        "deleted_user_id": deleted_user_id,
    }


@router.post(
    "/logout",
    response_model=AuthLogoutResponse,
    summary="Sign out user session"
)
async def logout(
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Sign out user - revokes the current JWT token server-side across all instances.
    Instructs frontend client to clear token from localStorage or cookies.
    """
    # Extract token from Authorization header
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header[7:]  # Remove "Bearer "
        revoke_token(token, db=db)
    
    return AuthLogoutResponse(
        status="success",
        message="Logged out successfully"
    )


# =========================================================================
# PASSWORD RESET ENDPOINTS
# =========================================================================

@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    summary="Request a password reset link via email"
)
def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Request a password reset link for the given email.
    Always returns success to prevent email enumeration attacks.
    """
    client_ip = get_trusted_client_ip(request)
    forgot_password_rate_limiter.check(
        client_ip,
        settings.FORGOT_PASSWORD_RATE_LIMIT_PER_MIN,
        "Too many password reset requests. Please wait a minute and try again.",
    )
    success = request_password_reset(db, payload.email)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to process password reset request."
        )
    return ForgotPasswordResponse()


@router.post(
    "/reset-password",
    response_model=ResetPasswordResponse,
    summary="Reset password using a valid reset token"
)
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db)
):
    """
    Reset user password using a valid reset token from email.
    """
    forgot_password_rate_limiter.check(
        f"reset:{get_trusted_client_ip(request)}",
        settings.FORGOT_PASSWORD_RATE_LIMIT_PER_MIN,
        "Too many password reset attempts. Please wait a minute and try again.",
    )
    if payload.password != payload.confirm_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Passwords do not match."
        )
    
    success = reset_password_with_token(db, payload.token, payload.password)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired reset token."
        )
    
    return ResetPasswordResponse()


@router.post(
    "/admin/users/{user_id}/reset-password",
    response_model=AdminResetPasswordResponse,
    summary="Admin: Reset any user's password"
)
def admin_reset_user_password(
    user_id: str,
    payload: AdminResetPasswordRequest,
    current_admin: User = Depends(get_current_admin),
    db: Session = Depends(get_db)
):
    """
    Admin can reset any user's password directly.
    Requires admin role.
    """
    success = admin_reset_password(db, user_id, payload.password, current_admin)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to reset password."
        )
    return AdminResetPasswordResponse()


@router.post(
    "/admin/users/{user_id}/set-password",
    response_model=ManagerSetPasswordResponse,
    summary="User Manager: Set a student's password"
)
def manager_set_student_password(
    user_id: str,
    payload: ManagerSetPasswordRequest,
    current_manager: User = Depends(get_current_user_manager),
    db: Session = Depends(get_db)
):
    """
    User Manager can set a student's password.
    Requires admin or user_manager role.
    Only works on student accounts.
    """
    success = manager_set_password(db, user_id, payload.password, current_manager)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to set password."
        )
    return ManagerSetPasswordResponse()
