import json
import logging
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.auth import _user_to_response
from app.database import get_db
from app.models.schemas import (
    AdminUserListItem,
    AdminUserHistoryItem,
    AdminUserUpdateRequest,
    AdminUserStatusUpdateRequest,
    UserRoleUpdateRequest,
    UserResponse,
)
from app.models.user import User
from app.models.audit_log import AuditLog, AuditAction
from app.services.auth_service import get_current_admin, get_trusted_client_ip
from app.services.db_service import db_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin", tags=["Admin"])


@router.get(
    "/users",
    response_model=List[AdminUserListItem],
    summary="List all users with aggregated quiz performance stats (Admin Only)",
)
def list_admin_users(
    current_admin: User = Depends(get_current_admin),
):
    """
    Returns all registered users with:
    - quizzes_taken: Total completed quizzes
    - avg_score: Average percentage score across completed quizzes
    - last_active: Timestamp of most recent completed attempt
    Guarded: Admin only (returns 403 for non-admin users, 401 if unauthenticated).
    """
    if not db_service:
        return []
    return db_service.get_admin_users()


@router.get(
    "/users/{user_id}/history",
    response_model=List[AdminUserHistoryItem],
    summary="Retrieve complete quiz attempt history for a specific user (Admin Only)",
)
def get_user_history(
    user_id: str,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    """
    Returns one user's quiz attempt history ordered newest first.
    Returns 404 if the user does not exist.
    Guarded: Admin only (returns 403 for non-admin users).
    """
    target_user = db.query(User).filter(User.id == user_id).first()
    if not target_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"User with ID '{user_id}' not found.",
        )

    if not db_service:
        return []

    return db_service.get_user_quiz_history(user_id=user_id)


def _record_admin_audit(
    db: Session,
    current_admin: User,
    action: str,
    target_id: str,
    old_value: str,
    new_value: str,
    request: Request,
) -> None:
    """Best-effort write to audit_logs for admin mutations."""
    try:
        audit = AuditLog(
            actor_id=current_admin.id,
            action=action,
            target_id=target_id,
            old_value=old_value,
            new_value=new_value,
            ip_address=get_trusted_client_ip(request),
            user_agent=request.headers.get("user-agent"),
            metadata_json=json.dumps({"admin_email": current_admin.email}),
        )
        db.add(audit)
        db.commit()
    except Exception as exc:
        logger.warning("Failed to write audit log (%s): %s", action, exc)
        db.rollback()


@router.get(
    "/users/{user_id}",
    response_model=AdminUserListItem,
    summary="Get a user's full profile and quiz stats (Admin Only)",
)
def get_admin_user(
    user_id: str,
    current_admin: User = Depends(get_current_admin),
):
    """Retrieve one user's profile details and aggregated stats."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )
    return db_service.get_admin_user_detail(user_id=user_id)


@router.patch(
    "/users/{user_id}/role",
    response_model=UserResponse,
    summary="Promote or demote a user role (Admin Only)",
)
def update_user_role(
    user_id: str,
    payload: UserRoleUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    """
    Changes a user's role to 'admin' or 'student'.
    Guards:
    - Only 'admin' or 'student' allowed (422 Unprocessable Entity otherwise).
    - An admin cannot demote their own account (400 Bad Request).
    - The last remaining admin cannot be demoted (400 Bad Request).
    """
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    target_user = db.query(User).filter(User.id == user_id).first()
    if not target_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"User with ID '{user_id}' not found.",
        )

    old_role = target_user.role
    new_role = payload.role

    updated_user = db_service.update_user_role(
        target_user_id=user_id,
        new_role=new_role,
        current_admin_id=current_admin.id,
    )

    _record_admin_audit(
        db=db,
        current_admin=current_admin,
        action=AuditAction.USER_ROLE_CHANGE,
        target_id=user_id,
        old_value=old_role,
        new_value=new_role,
        request=request,
    )
    return _user_to_response(updated_user)


@router.patch(
    "/users/{user_id}",
    response_model=UserResponse,
    summary="Update a user's profile, role, or active status (Admin Only)",
)
def update_admin_user(
    user_id: str,
    payload: AdminUserUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    """Admin can edit name, email, role, active status, phone, bio, avatar, and quiz language."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    before_user = db.query(User).filter(User.id == user_id).first()
    if not before_user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"User with ID '{user_id}' not found.",
        )
    before_snapshot = json.dumps({
        "email": before_user.email,
        "role": before_user.role,
        "is_active": bool(before_user.is_active),
    })

    updated_user, changed_fields = db_service.update_user_admin(
        target_user_id=user_id,
        payload=payload,
        current_admin_id=current_admin.id,
    )
    if changed_fields:
        _record_admin_audit(
            db=db,
            current_admin=current_admin,
            action=AuditAction.USER_UPDATE,
            target_id=user_id,
            old_value=before_snapshot,
            new_value=json.dumps({
                "changed": changed_fields,
                "email": updated_user.email,
                "role": updated_user.role,
                "is_active": bool(updated_user.is_active),
            }),
            request=request,
        )
    return _user_to_response(updated_user)


@router.patch(
    "/users/{user_id}/status",
    response_model=UserResponse,
    summary="Activate or suspend a user account (Admin Only)",
)
def update_admin_user_status(
    user_id: str,
    payload: AdminUserStatusUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    """Toggle user active status (suspend/reactivate) with admin safety guards."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    patch_payload = AdminUserUpdateRequest(is_active=payload.is_active)
    updated_user, changed_fields = db_service.update_user_admin(
        target_user_id=user_id,
        payload=patch_payload,
        current_admin_id=current_admin.id,
    )
    if changed_fields:
        action = AuditAction.USER_ACTIVATE if payload.is_active else AuditAction.USER_DEACTIVATE
        _record_admin_audit(
            db=db,
            current_admin=current_admin,
            action=action,
            target_id=user_id,
            old_value=str(not payload.is_active),
            new_value=str(payload.is_active),
            request=request,
        )
    return _user_to_response(updated_user)


@router.delete(
    "/users/{user_id}",
    summary="Delete a user account safely (Admin Only)",
)
def delete_admin_user(
    user_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_admin: User = Depends(get_current_admin),
):
    """Permanently delete a user after reassigning content and cleaning quiz session records."""
    if not db_service:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service unavailable.",
        )

    deleted_info = db_service.delete_user_admin(
        target_user_id=user_id,
        current_admin_id=current_admin.id,
    )
    _record_admin_audit(
        db=db,
        current_admin=current_admin,
        action=AuditAction.USER_DELETE,
        target_id=user_id,
        old_value=json.dumps(deleted_info),
        new_value="deleted",
        request=request,
    )
    return {
        "status": "success",
        "message": "User deleted successfully.",
        "deleted_user_id": user_id,
    }


@router.get(
    "/feedback",
    response_model=List[dict],
    summary="List all question feedback entries (Admin Only)",
)
def list_admin_feedback(
    limit: int = 100,
    current_admin: User = Depends(get_current_admin),
):
    """Admin view: Retrieve question feedbacks across all quizzes."""
    if not db_service:
        return []
    return db_service.get_all_feedback(limit=limit)
