"""Authenticated RBAC-enforced global search router."""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.deps import get_current_user, get_db
from app.models import User
from app.schemas_search import GlobalSearchResponse
from app.services.search_service import (
    DEFAULT_CATEGORY_LIMIT,
    MAX_CATEGORY_LIMIT,
    VALID_SEARCH_CATEGORIES,
    execute_global_search,
)

router = APIRouter(
    prefix="/search",
    tags=["Search"],
)


@router.get(
    "",
    response_model=GlobalSearchResponse,
    summary="Global RBAC Search",
)
def global_search(
    q: str = Query(default="", max_length=120, description="Search term"),
    category: Optional[str] = Query(
        default=None,
        description="Optional category filter",
    ),
    limit: int = Query(default=DEFAULT_CATEGORY_LIMIT, ge=1, le=MAX_CATEGORY_LIMIT),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Search employees, departments, attendance, timesheets, approvals, screenshots, activities, and app usage."""
    if category and category not in VALID_SEARCH_CATEGORIES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid search category '{category}'.",
        )

    return execute_global_search(
        db=db,
        current_user=current_user,
        query_text=q,
        category=category,
        limit=limit,
        offset=offset,
    )
