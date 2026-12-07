
"""Authentication routes: login, current user profile, and change password."""

from datetime import datetime, timedelta, timezone
import time
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.deps import attach_user_profile_context, get_current_user, get_db
from app.models import AgentDevice, AuditLog, User
from app.schemas import (
    AvatarUploadRequest,
    AvatarUploadResponse,
    ChangePasswordRequest,
    LoginRequest,
    MessageResponse,
    SelfProfileUpdate,
    TokenResponse,
    UserOut,
)
from app.schemas_admin import DashboardPreferencesUpdate
from app.security import create_access_token, hash_password, verify_password
from app.services.admin_ops_service import (
    get_branding_info,
    get_dashboard_preferences,
    read_branding_logo_bytes,
    save_dashboard_preferences,
)
from app.services.audit_service import extract_request_meta, record_audit_log
from app.services.policy_service import (
    get_session_timeout_minutes,
    is_password_rotation_due,
    validate_password_against_org_policy,
)
from app.services.r2_service import (
    decode_and_validate_image,
    delete_avatar_bytes,
    read_avatar_bytes,
    store_avatar_bytes,
)

IST = timezone(timedelta(hours=5, minutes=30))


router = APIRouter(prefix="/auth", tags=["Auth"])


@router.post("/login", response_model=TokenResponse)
def login(
    payload: LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """
    Authenticate using email or employee_code and password.

    Only approved and active accounts can log in.
    """

    identifier = payload.identifier.strip().lower()
    ip_addr, ua = extract_request_meta(request)

    # Find the user using email or employee_code.
    user = (
        db.query(User)
        .filter(
            or_(
                func.lower(User.email) == identifier,
                func.lower(User.employee_code) == identifier,
            )
        )
        .first()
    )

    # Verify credentials.
    if user is None or not verify_password(
        payload.password,
        user.password_hash,
    ):
        record_audit_log(
            db,
            actor=user,
            actor_email=identifier,
            action="login_failed",
            module="auth",
            status="failure",
            ip_address=ip_addr,
            user_agent=ua,
            details=f"Failed login attempt for '{identifier}'",
            auto_commit=True,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email/employee code or password.",
        )

    now_ist = datetime.now(IST).replace(tzinfo=None)

    # Enforce active/scheduled suspensions (and auto-restore only if scheduled end has passed).
    if user.account_status == "suspended":
        if user.suspended_until is not None and user.suspended_until <= now_ist:
            user.account_status = "approved"
            user.is_active = True
            user.suspended_at = None
            user.suspended_until = None
            user.suspension_reason = None
            user.suspended_by = None
            for dev in db.query(AgentDevice).filter(AgentDevice.user_id == user.id, AgentDevice.is_revoked.is_(True)).all():
                meta = dict(dev.metadata_json) if isinstance(dev.metadata_json, dict) else {}
                if meta.pop("revoked_by_suspension", False):
                    dev.is_revoked = False
                    dev.status = "offline"
                    dev.metadata_json = meta
                    dev.updated_at = now_ist
            record_audit_log(
                db,
                actor=user,
                action="user_suspension_expired",
                module="auth",
                target_type="user",
                target_id=user.id,
                status="success",
                ip_address=ip_addr,
                user_agent=ua,
                details=f"Scheduled suspension ended for {user.email}",
            )
        else:
            until_label = (
                f" until {user.suspended_until.strftime('%d %b %Y %I:%M %p')} IST"
                if user.suspended_until
                else ""
            )
            reason_label = f" Reason: {user.suspension_reason}." if user.suspension_reason else ""
            record_audit_log(
                db,
                actor=user,
                action="login_blocked_suspended",
                module="auth",
                target_type="user",
                target_id=user.id,
                status="denied",
                ip_address=ip_addr,
                user_agent=ua,
                details=f"Blocked login for suspended user{until_label}",
                auto_commit=True,
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Your account is suspended{until_label}.{reason_label} Please contact an administrator.",
            )

    # Block accounts awaiting administrator approval.
    if user.account_status != "approved":
        record_audit_log(
            db,
            actor=user,
            action="login_blocked_unapproved",
            module="auth",
            status="denied",
            ip_address=ip_addr,
            user_agent=ua,
            details=f"Blocked login for status={user.account_status}",
            auto_commit=True,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is not approved. Please contact an administrator.",
        )

    # Block inactive accounts.
    if not user.is_active:
        record_audit_log(
            db,
            actor=user,
            action="login_blocked_inactive",
            module="auth",
            status="denied",
            ip_address=ip_addr,
            user_agent=ua,
            details="Blocked login for inactive/suspended user",
            auto_commit=True,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is inactive or suspended. Please contact an administrator.",
        )

    # Enforce password rotation policy if configured
    if is_password_rotation_due(db, user, now_ist):
        user.must_change_password = True

    # Update the last login timestamp using MySQL server time.
    user.last_login_at = func.now()
    record_audit_log(
        db,
        actor=user,
        action="login_success",
        module="auth",
        target_type="user",
        target_id=user.id,
        status="success",
        ip_address=ip_addr,
        user_agent=ua,
        details=f"Authenticated session issued for role={user.role}",
    )
    db.commit()
    db.refresh(user)

    # Ensure token iat_ms is strictly newer than any historical suspension timestamp.
    latest_rev = (
        db.query(AuditLog)
        .filter(
            AuditLog.target_id == user.id,
            AuditLog.action.in_(["user_suspended", "user_disabled"]),
        )
        .order_by(AuditLog.created_at.desc())
        .first()
    )
    min_iat_ms = int(time.time() * 1000)
    if latest_rev is not None:
        rev_meta = latest_rev.metadata_json if isinstance(latest_rev.metadata_json, dict) else {}
        rev_ms = rev_meta.get("revoked_at_ms")
        if rev_ms is not None:
            min_iat_ms = max(min_iat_ms, int(rev_ms) + 1)

    timeout_minutes = get_session_timeout_minutes(db)
    # Generate JWT with the user's UUID as the subject and configured session timeout.
    token = create_access_token(
        data={
            "sub": str(user.id),
            "role": user.role,
            "iat_ms": min_iat_ms,
        },
        expires_delta=timedelta(minutes=timeout_minutes),
    )

    attach_user_profile_context(db, user)

    return TokenResponse(
        access_token=token,
        token_type="bearer",
        user=user,
    )


@router.get("/me", response_model=UserOut)
def get_me(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """Return the currently authenticated user's profile."""

    return attach_user_profile_context(db, current_user)


@router.patch("/me", response_model=UserOut)
def update_me(
    payload: SelfProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """Update permitted personal profile fields for the authenticated user."""

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        return current_user

    for field, value in updates.items():
        setattr(current_user, field, value)

    current_user.updated_at = datetime.now(IST).replace(tzinfo=None)
    db.commit()
    db.refresh(current_user)
    return attach_user_profile_context(db, current_user)


@router.post("/me/avatar", response_model=AvatarUploadResponse)
def upload_my_avatar(
    payload: AvatarUploadRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AvatarUploadResponse:
    """Upload and persist the authenticated user's profile avatar."""

    raw_bytes, ext, content_type = decode_and_validate_image(payload.image_base64)
    store_avatar_bytes(current_user.id, raw_bytes, ext, content_type)

    avatar_url = f"/auth/avatars/{current_user.id}?v={int(time.time() * 1000)}"
    current_user.avatar_url = avatar_url
    current_user.updated_at = datetime.now(IST).replace(tzinfo=None)
    db.commit()
    db.refresh(current_user)

    return AvatarUploadResponse(
        message="Profile photo uploaded successfully.",
        avatar_url=avatar_url,
        user=current_user,
    )


@router.delete("/me/avatar", response_model=UserOut)
def delete_my_avatar(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """Remove the authenticated user's profile avatar."""

    delete_avatar_bytes(current_user.id)
    current_user.avatar_url = None
    current_user.updated_at = datetime.now(IST).replace(tzinfo=None)
    db.commit()
    db.refresh(current_user)
    return attach_user_profile_context(db, current_user)


@router.get("/avatars/{user_id}")
def get_user_avatar(
    user_id: UUID,
    db: Session = Depends(get_db),
):
    """Serve stored avatar image bytes for an active user."""

    user = db.query(User).filter(User.id == str(user_id)).first()
    if user is None or not user.is_active or not user.avatar_url:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Avatar not found.",
        )

    raw_bytes, media_type = read_avatar_bytes(user.id)
    return Response(
        content=raw_bytes,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=300"},
    )


@router.post("/change-password", response_model=MessageResponse)
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Change the authenticated user's password."""

    if not verify_password(
        payload.old_password,
        current_user.password_hash,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    if payload.old_password == payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from the current password.",
        )

    validate_password_against_org_policy(db, payload.new_password)

    current_user.password_hash = hash_password(payload.new_password)
    current_user.must_change_password = False
    record_audit_log(
        db,
        actor=current_user,
        action="password_changed",
        module="auth",
        target_type="user",
        target_id=current_user.id,
        details="User rotated account password",
    )

    db.commit()
    db.refresh(current_user)

    return MessageResponse(
        message="Password changed successfully."
    )


@router.get("/branding", summary="Public Organization Branding Metadata")
def read_public_branding(db: Session = Depends(get_db)):
    """Return safe organization branding (name, tagline, accent, logo URL) for login and sidebar."""
    return get_branding_info(db)


@router.get("/branding/logo", summary="Download Custom Company Logo")
def read_public_branding_logo():
    """Serve custom uploaded company logo image bytes."""
    raw, media_type = read_branding_logo_bytes()
    return Response(content=raw, media_type=media_type, headers={"Cache-Control": "public, max-age=300"})


@router.get("/me/dashboard-preferences", summary="Get Personal Dashboard Customization")
def read_my_dashboard_preferences(current_user: User = Depends(get_current_user)):
    """Return authenticated user's saved personal dashboard layout preferences."""
    return get_dashboard_preferences(current_user.id)


@router.put("/me/dashboard-preferences", summary="Save Personal Dashboard Customization")
def update_my_dashboard_preferences(
    payload: DashboardPreferencesUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Persist authenticated user's personal dashboard widget visibility, order, and refresh preferences."""
    return save_dashboard_preferences(db, current_user, payload)
