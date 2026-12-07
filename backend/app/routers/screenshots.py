"""Authenticated screenshot capture upload and HR/Admin retrieval API routes."""

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import User
from app.schemas_screenshots import (
    ScreenshotListResponse,
    ScreenshotUploadRequest,
    ScreenshotUploadResponse,
)
from app.services.audit_service import extract_request_meta
from app.services.screenshot_service import (
    fetch_screenshot_image_for_user,
    list_screenshots,
    upload_employee_screenshot,
)

router = APIRouter(
    prefix="/screenshots",
    tags=["Screenshots"],
)


@router.post(
    "",
    response_model=ScreenshotUploadResponse,
    summary="Upload Employee Screenshot",
)
@router.post(
    "/upload",
    response_model=ScreenshotUploadResponse,
    include_in_schema=False,
)
def upload_screenshot(
    payload: ScreenshotUploadRequest,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Store an authenticated employee screenshot and persist MySQL metadata."""
    ip_addr, ua = extract_request_meta(request)
    data, deduplicated, provider = upload_employee_screenshot(
        db=db,
        current_user=current_user,
        image_base64=payload.image_base64,
        captured_at=payload.captured_at,
        ip_address=ip_addr,
        user_agent=ua,
    )
    return {
        "message": (
            "Duplicate screenshot within capture window ignored."
            if deduplicated
            else "Screenshot uploaded successfully."
        ),
        "data": data,
        "deduplicated": deduplicated,
        "storage_provider": provider,
    }


@router.get(
    "",
    response_model=ScreenshotListResponse,
    summary="List Screenshots with RBAC & Filters",
)
def get_screenshots(
    employee_id: Optional[str] = Query(default=None),
    target_date: Optional[date] = Query(default=None, alias="date"),
    start_date: Optional[date] = Query(default=None),
    end_date: Optional[date] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Retrieve paginated screenshot metadata filtered by role, employee, and IST date."""
    return list_screenshots(
        db=db,
        current_user=current_user,
        employee_id=employee_id,
        target_date=target_date,
        start_date=start_date,
        end_date=end_date,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{screenshot_id}/image",
    summary="Download Protected Screenshot Image",
)
def get_screenshot_image(
    screenshot_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Stream screenshot binary image after enforcing JWT + role permissions."""
    raw_bytes, media_type = fetch_screenshot_image_for_user(
        db=db,
        current_user=current_user,
        screenshot_id=screenshot_id,
    )
    return Response(
        content=raw_bytes,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=300"},
    )
