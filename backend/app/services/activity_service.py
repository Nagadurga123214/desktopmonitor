"""Business logic for application/website activity ingestion, categorization, and reporting."""

import logging
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from urllib.parse import urlparse

from fastapi import HTTPException, status
from sqlalchemy import func, or_
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.models import AppUsage, AttendanceRecord, AuditLog, MonitorSettings, User

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30))

DOMAIN_REGEX = re.compile(
    r"^(?:localhost|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$"
)

PRODUCTIVE_DOMAINS = {
    "github.com",
    "gitlab.com",
    "bitbucket.org",
    "stackoverflow.com",
    "developer.mozilla.org",
    "docs.python.org",
    "fastapi.tiangolo.com",
    "react.dev",
    "typescriptlang.org",
    "npmjs.com",
    "pypi.org",
    "learn.microsoft.com",
    "aws.amazon.com",
    "cloud.google.com",
    "portal.azure.com",
    "atlassian.net",
    "linear.app",
    "notion.so",
    "figma.com",
    "postman.com",
    "slack.com",
    "teams.microsoft.com",
    "outlook.office.com",
    "mail.google.com",
    "calendar.google.com",
    "docs.google.com",
    "sheets.google.com",
    "drive.google.com",
    "localhost",
    "127.0.0.1",
}

UNPRODUCTIVE_DOMAINS = {
    "youtube.com",
    "netflix.com",
    "twitch.tv",
    "instagram.com",
    "facebook.com",
    "tiktok.com",
    "reddit.com",
    "x.com",
    "twitter.com",
    "pinterest.com",
    "hotstar.com",
    "primevideo.com",
    "spotify.com",
    "9gag.com",
    "discord.com",
}

PRODUCTIVE_APPS = {
    "vs code",
    "visual studio",
    "postman",
    "windows terminal",
    "command prompt",
    "powershell",
    "microsoft excel",
    "microsoft word",
    "microsoft powerpoint",
    "microsoft outlook",
    "microsoft teams",
    "slack",
    "desktop monitor",
    "cursor",
    "pycharm",
    "intellij idea",
    "docker desktop",
}

UNPRODUCTIVE_APPS = {
    "spotify",
    "netflix",
    "vlc media player",
    "steam",
    "epic games",
}


def ist_now() -> datetime:
    """Return current IST as naive datetime for MySQL DATETIME columns."""
    return datetime.now(IST).replace(tzinfo=None)


def _normalize_ist(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(microsecond=0)
    return value.astimezone(IST).replace(tzinfo=None, microsecond=0)


def normalize_domain_only(raw_value: Optional[str]) -> Optional[str]:
    """Strip any accidental path/query/scheme and extract lowercase domain only."""
    if not raw_value:
        return None
    text = raw_value.strip()
    if not text or any(ch.isspace() for ch in text):
        return None
    lower = text.lower()
    if lower.startswith(
        (
            "chrome://",
            "edge://",
            "about:",
            "file://",
            "chrome-extension://",
            "moz-extension://",
            "view-source:",
        )
    ):
        return None

    candidate = text if "://" in text else f"https://{text}"
    try:
        parsed = urlparse(candidate)
    except ValueError:
        return None

    host = (parsed.hostname or "").lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]

    if not host:
        return None
    if host == "127.0.0.1" or DOMAIN_REGEX.match(host):
        return host[:255]
    return None


def classify_usage_category(app_name: Optional[str], domain: Optional[str]) -> str:
    """Classify app/website activity into productive, unproductive, or neutral."""
    clean_domain = normalize_domain_only(domain)
    if clean_domain:
        if any(
            clean_domain == d or clean_domain.endswith(f".{d}")
            for d in UNPRODUCTIVE_DOMAINS
        ):
            return "unproductive"
        if any(
            clean_domain == d or clean_domain.endswith(f".{d}")
            for d in PRODUCTIVE_DOMAINS
        ):
            return "productive"
        return "neutral"

    clean_app = (app_name or "").strip().lower()
    if clean_app in UNPRODUCTIVE_APPS:
        return "unproductive"
    if clean_app in PRODUCTIVE_APPS:
        return "productive"
    return "neutral"


def _resolve_shift_for_user(
    db: Session, user_id: str, requested_attendance_id: Optional[str]
) -> Optional[AttendanceRecord]:
    if requested_attendance_id:
        own = (
            db.query(AttendanceRecord)
            .filter(
                AttendanceRecord.id == requested_attendance_id,
                AttendanceRecord.user_id == user_id,
            )
            .first()
        )
        if own is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Activity telemetry attendance_id does not belong to the authenticated employee.",
            )
        if own.status != "working":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot upload queued activity to a closed, paused, or suspended shift.",
            )
        return own

    return (
        db.query(AttendanceRecord)
        .filter(
            AttendanceRecord.user_id == user_id,
            AttendanceRecord.status == "working",
        )
        .order_by(AttendanceRecord.clock_in.desc())
        .first()
    )


def ingest_app_usage_batch(db: Session, current_user: User, items: list) -> dict:
    """Persist a batch of app/website usage samples with settings and deduplication."""
    settings = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    if settings and settings.app_tracking_enabled is False:
        return {
            "message": "App & website tracking is currently disabled by administrator settings.",
            "accepted_count": 0,
            "deduplicated_count": 0,
            "skipped": True,
        }

    try:
        latest_suspension = (
            db.query(AuditLog)
            .filter(
                AuditLog.target_id == current_user.id,
                AuditLog.action.in_(["user_suspended", "user_disabled"]),
            )
            .order_by(AuditLog.created_at.desc())
            .first()
        )
    except OperationalError as exc:
        if "no such table" in str(exc).lower():
            latest_suspension = None
        else:
            raise
    suspension_cutoff = latest_suspension.created_at if latest_suspension else None

    accepted = 0
    deduplicated = 0
    now = ist_now()
    seen_in_batch: set[tuple[str, str, str, datetime, Optional[str]]] = set()

    try:
        for item in items:
            shift = _resolve_shift_for_user(db, current_user.id, item.attendance_id)
            if shift is None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Active working shift is required to record application or website activity.",
                )

            clean_app = " ".join((item.app_name or "").split())[:150] or "Unknown App"
            clean_title = " ".join((item.window_title or "").split())[:255] or None
            clean_domain = normalize_domain_only(item.domain)
            started_ist = _normalize_ist(item.started_at)

            if suspension_cutoff is not None and started_ist <= suspension_cutoff:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Stale telemetry captured before or during account suspension cannot be uploaded.",
                )

            dedup_key = (current_user.id, shift.id, clean_app, started_ist, clean_domain)
            if dedup_key in seen_in_batch:
                deduplicated += 1
                continue

            dup_query = db.query(AppUsage).filter(
                AppUsage.user_id == current_user.id,
                AppUsage.attendance_id == shift.id,
                AppUsage.app_name == clean_app,
                AppUsage.started_at == started_ist,
            )
            if clean_domain is None:
                dup_query = dup_query.filter(AppUsage.domain.is_(None))
            else:
                dup_query = dup_query.filter(AppUsage.domain == clean_domain)

            if dup_query.first() is not None:
                seen_in_batch.add(dedup_key)
                deduplicated += 1
                continue

            seen_in_batch.add(dedup_key)
            db.add(
                AppUsage(
                    id=str(uuid.uuid4()),
                    user_id=current_user.id,
                    attendance_id=shift.id,
                    app_name=clean_app,
                    window_title=clean_title,
                    domain=clean_domain,
                    started_at=started_ist,
                    duration_seconds=int(item.duration_seconds),
                    created_at=now,
                )
            )
            accepted += 1

        db.commit()
        return {
            "message": f"Recorded {accepted} usage sample(s).",
            "accepted_count": accepted,
            "deduplicated_count": deduplicated,
            "skipped": False,
        }
    except Exception as exc:
        db.rollback()
        if isinstance(exc, HTTPException):
            raise
        logger.exception("Failed ingesting app usage batch")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save application usage batch.",
        ) from exc


def get_app_usage_report(
    db: Session,
    current_user: User,
    employee_id: Optional[str] = None,
    target_date: Optional[date] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    category_filter: Optional[str] = None,
    limit: int = 500,
    offset: int = 0,
) -> dict:
    """Return categorized application and website usage timeline + summary with RBAC."""
    role = (current_user.role or "").strip().lower()
    query = db.query(AppUsage)

    if role == "employee":
        if employee_id and employee_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Employees can only inspect their own application usage.",
            )
        query = query.filter(AppUsage.user_id == current_user.id)
    elif role == "team_lead":
        dept = (current_user.department or "").strip()
        if dept:
            allowed_ids = [
                u.id
                for u in db.query(User.id)
                .filter((func.lower(User.department) == dept.lower()) | (User.id == current_user.id))
                .all()
            ]
        else:
            allowed_ids = [current_user.id]

        if employee_id:
            if employee_id not in allowed_ids:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You can only view usage for employees in your department.",
                )
            query = query.filter(AppUsage.user_id == employee_id)
        else:
            query = query.filter(AppUsage.user_id.in_(allowed_ids or [current_user.id]))
    elif role in ("manager", "hr", "admin", "super_admin"):
        if employee_id:
            query = query.filter(AppUsage.user_id == employee_id)
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to view application usage reports.",
        )

    eff_start = start_date or target_date
    eff_end = end_date or target_date
    if eff_start:
        query = query.filter(AppUsage.started_at >= datetime.combine(eff_start, datetime.min.time()))
    if eff_end:
        query = query.filter(
            AppUsage.started_at < datetime.combine(eff_end + timedelta(days=1), datetime.min.time())
        )

    all_rows = query.order_by(AppUsage.started_at.desc()).limit(5000).all()

    settings = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
    app_tracking_enabled = True if settings is None else bool(settings.app_tracking_enabled)

    total_seconds = 0
    web_seconds = 0
    productive_seconds = 0
    unproductive_seconds = 0
    neutral_seconds = 0

    app_map: dict[str, dict] = {}
    web_map: dict[str, dict] = {}
    enriched_rows = []

    for r in all_rows:
        dur = max(0, int(r.duration_seconds or 0))
        cat = classify_usage_category(r.app_name, r.domain)
        if category_filter and category_filter != "all" and cat != category_filter:
            continue

        total_seconds += dur
        if cat == "productive":
            productive_seconds += dur
        elif cat == "unproductive":
            unproductive_seconds += dur
        else:
            neutral_seconds += dur

        app_key = (r.app_name or "Unknown App").strip()
        if app_key not in app_map:
            app_map[app_key] = {
                "app_name": app_key,
                "category": classify_usage_category(app_key, None),
                "total_seconds": 0,
                "samples": 0,
            }
        app_map[app_key]["total_seconds"] += dur
        app_map[app_key]["samples"] += 1

        if r.domain:
            web_seconds += dur
            dom_key = r.domain.lower()
            if dom_key not in web_map:
                web_map[dom_key] = {
                    "domain": dom_key,
                    "browser_name": app_key,
                    "category": cat,
                    "total_seconds": 0,
                    "visits": 0,
                }
            web_map[dom_key]["total_seconds"] += dur
            web_map[dom_key]["visits"] += 1

        enriched_rows.append(
            {
                "id": r.id,
                "user_id": r.user_id,
                "attendance_id": r.attendance_id,
                "app_name": r.app_name,
                "window_title": r.window_title,
                "domain": r.domain,
                "category": cat,
                "started_at": r.started_at,
                "ended_at": r.started_at + timedelta(seconds=dur),
                "duration_seconds": dur,
                "created_at": r.created_at,
            }
        )

    top_apps = sorted(app_map.values(), key=lambda x: x["total_seconds"], reverse=True)
    top_websites = sorted(web_map.values(), key=lambda x: x["total_seconds"], reverse=True)

    target_user_id = current_user.id if role == "employee" else employee_id
    attendance_status = None
    active_attendance_id = None
    if target_user_id:
        today_ist = datetime.now(IST).date()
        shift = (
            db.query(AttendanceRecord)
            .filter(
                AttendanceRecord.user_id == target_user_id,
                or_(
                    AttendanceRecord.status.in_(("working", "on_break")),
                    AttendanceRecord.work_date == today_ist,
                ),
            )
            .order_by(AttendanceRecord.clock_in.desc())
            .first()
        )
        if shift is None:
            attendance_status = "not_checked_in"
        else:
            attendance_status = shift.status
            if shift.status == "working":
                active_attendance_id = shift.id

    last_sample_at = all_rows[0].started_at if all_rows else None

    return {
        "data": enriched_rows[offset : offset + limit],
        "total_count": len(enriched_rows),
        "summary": {
            "total_seconds": total_seconds,
            "web_seconds": web_seconds,
            "productive_seconds": productive_seconds,
            "unproductive_seconds": unproductive_seconds,
            "neutral_seconds": neutral_seconds,
            "app_tracking_enabled": app_tracking_enabled,
            "attendance_status": attendance_status,
            "active_attendance_id": active_attendance_id,
            "last_sample_at": last_sample_at,
            "top_apps": top_apps,
            "top_websites": top_websites,
        },
    }
