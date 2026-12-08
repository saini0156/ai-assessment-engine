import logging
from typing import List
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.schemas import (
    AdminUserListItem,
    AdminUserHistoryItem,
    UserRoleUpdateRequest,
    UserResponse,
)
from app.models.user import User
from app.models.audit_log import AuditLog, AuditAction
from app.services.auth_service import get_current_admin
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

    # Get target user before update for audit log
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

    # Audit log the role change
    try:
        audit = AuditLog(
            actor_id=current_admin.id,
            action=AuditAction.USER_ROLE_CHANGE,
            target_id=user_id,
            old_value=old_role,
            new_value=new_role,
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent"),
            metadata_json=f'{{"admin_email": "{current_admin.email}"}}'
        )
        db.add(audit)
        db.commit()
    except Exception as e:
        logger.warning("Failed to write audit log for role change: %s", e)
        db.rollback()

    return UserResponse(
        id=updated_user.id,
        full_name=updated_user.full_name,
        name=updated_user.full_name,
        email=updated_user.email,
        role=updated_user.role,
        is_active=updated_user.is_active,
        created_at=str(updated_user.created_at) if updated_user.created_at else None,
    )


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
