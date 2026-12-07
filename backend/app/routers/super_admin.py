"""Dedicated Super Administrator governance, admin lifecycle, health, and retention APIs."""

from uuid import UUID

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from app.deps import get_db, require_role_and_permission
from app.models import User
from app.schemas import (
    MessageResponse,
    ResetPasswordRequest,
    SuspendUserRequest,
    UserCreate,
    UserRole,
    UserUpdate,
)
from app.services.super_admin_service import (
    create_privileged_account,
    disable_privileged_account,
    export_config_snapshot,
    get_backup_retention_summary,
    get_super_admin_overview,
    get_system_health_report,
    list_privileged_accounts,
    reinstate_privileged_account,
    reset_privileged_password,
    run_super_admin_retention_purge,
    suspend_privileged_account,
    update_privileged_account,
)

router = APIRouter(
    prefix="/super-admin",
    tags=["Super Admin"],
)

super_admin_required = Depends(require_role_and_permission(UserRole.super_admin, permission_code="admins.manage"))
super_admin_health_required = Depends(require_role_and_permission(UserRole.super_admin, permission_code="system.health"))


@router.get("/overview", summary="Super Admin System Overview")
def read_super_admin_overview(
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Return system-wide Super Admin KPIs, governance metrics, DB health, and security events."""
    return get_super_admin_overview(db)


@router.get("/admins", summary="List Administrator & Super Administrator Accounts")
def read_privileged_accounts(
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """List all admin and super_admin accounts (Super Admin only)."""
    items = list_privileged_accounts(db)
    return {"total": len(items), "items": items}


@router.post("/admins", status_code=201, summary="Create Administrator Account")
def create_admin_account(
    payload: UserCreate,
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Create a new Administrator or Super Administrator account (Super Admin only)."""
    return create_privileged_account(db, payload, current_sa)


@router.patch("/admins/{user_id}", summary="Update Administrator Account or Role")
def patch_admin_account(
    user_id: UUID,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Update or promote/demote an Administrator account (Super Admin only)."""
    return update_privileged_account(db, str(user_id), payload, current_sa)


@router.post("/admins/{user_id}/suspend", summary="Suspend Administrator Account")
def suspend_admin_account(
    user_id: UUID,
    payload: SuspendUserRequest = Body(default_factory=SuspendUserRequest),
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Suspend an Administrator account and revoke active sessions (Super Admin only)."""
    return suspend_privileged_account(db, str(user_id), payload, current_sa)


@router.post("/admins/{user_id}/reinstate", summary="Reinstate Administrator Account")
def reinstate_admin_account(
    user_id: UUID,
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Reinstate a suspended Administrator account (Super Admin only)."""
    return reinstate_privileged_account(db, str(user_id), current_sa)


@router.post("/admins/{user_id}/disable", summary="Disable Administrator Account")
def disable_admin_account(
    user_id: UUID,
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Disable an Administrator account and revoke active sessions (Super Admin only)."""
    return disable_privileged_account(db, str(user_id), current_sa)


@router.post("/admins/{user_id}/reset-password", response_model=MessageResponse, summary="Reset Administrator Password")
def reset_admin_account_password(
    user_id: UUID,
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
    current_sa: User = super_admin_required,
):
    """Reset temporary password for an Administrator account (Super Admin only)."""
    return reset_privileged_password(db, str(user_id), payload.new_temporary_password, current_sa)


@router.get("/system-health", summary="MySQL Database & System Health Diagnostics")
def read_system_health(
    db: Session = Depends(get_db),
    current_sa: User = super_admin_health_required,
):
    """Inspect live MySQL table row counts, version, storage usage, and agent health."""
    return get_system_health_report(db)


@router.get("/backup-retention", summary="Backup & Screenshot Retention Summary")
def read_backup_retention(
    db: Session = Depends(get_db),
    current_sa: User = super_admin_health_required,
):
    """Inspect data retention policies and backup snapshot readiness."""
    return get_backup_retention_summary(db)


@router.get("/backup-retention/snapshot", summary="Export Configuration Backup Snapshot")
def download_config_snapshot(
    db: Session = Depends(get_db),
    current_sa: User = super_admin_health_required,
):
    """Export sanitized non-credential organization configuration JSON snapshot."""
    return export_config_snapshot(db, current_sa)


@router.post("/backup-retention/purge", summary="Run Expired Screenshot Retention Cleanup")
def trigger_retention_purge(
    db: Session = Depends(get_db),
    current_sa: User = super_admin_health_required,
):
    """Delete expired screenshots according to configured retention policy."""
    return run_super_admin_retention_purge(db, current_sa)
