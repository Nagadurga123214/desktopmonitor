"""Pydantic response schemas for authenticated global search."""

from typing import Optional

from pydantic import BaseModel, Field


class SearchResultItem(BaseModel):
    """Single categorized search result mapped to an authorized target route."""

    id: str
    category: str
    category_label: str
    title: str
    subtitle: str
    badge: Optional[str] = None
    route: str
    timestamp: Optional[str] = None
    entity_id: Optional[str] = None


class SearchCategoryGroup(BaseModel):
    """Result group for one searchable entity domain."""

    category: str
    label: str
    total: int = Field(ge=0)
    items: list[SearchResultItem] = Field(default_factory=list)


class GlobalSearchResponse(BaseModel):
    """Role-scoped paginated global search payload."""

    query: str
    role: str
    total: int = Field(ge=0)
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)
    has_more: bool = False
    categories: list[SearchCategoryGroup] = Field(default_factory=list)
    results: list[SearchResultItem] = Field(default_factory=list)
