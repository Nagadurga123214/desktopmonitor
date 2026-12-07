
"""Main FastAPI application entry point."""

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.config import settings
from app.deps import get_db
from app.routers import (
    activities,
    admin,
    attendance,
    auth,
    idle,
    reports,
    screenshots,
    search as search_router,
    settings as settings_router,
    super_admin as super_admin_router,
    users,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Validate application configuration during startup."""
    settings.validate()
    yield


app = FastAPI(
    title="Time Doctor Desktop Monitoring API",
    description="Backend API for employee desktop monitoring",
    version="1.0.0",
    lifespan=lifespan,
)


def _build_cors_origins() -> list[str]:
    raw_origins = [
        origin.strip().rstrip("/")
        for origin in settings.FRONTEND_ORIGIN.split(",")
        if origin.strip()
    ]
    origins = list(raw_origins)
    for origin in raw_origins:
        if "://localhost" in origin:
            alt = origin.replace("://localhost", "://127.0.0.1", 1)
            if alt not in origins:
                origins.append(alt)
        elif "://127.0.0.1" in origin:
            alt = origin.replace("://127.0.0.1", "://localhost", 1)
            if alt not in origins:
                origins.append(alt)
    return origins or ["http://localhost:5173", "http://127.0.0.1:5173"]


app.add_middleware(
    CORSMiddleware,
    allow_origins=_build_cors_origins(),
    allow_origin_regex=r"^(chrome|moz|extension)-extension://.*$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Register API routers.
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(attendance.router)
app.include_router(idle.router)
app.include_router(screenshots.router)
app.include_router(activities.router)
app.include_router(reports.router)
app.include_router(admin.router)
app.include_router(admin.notifications_router)
app.include_router(super_admin_router.router)
app.include_router(settings_router.router)
app.include_router(search_router.router)


@app.get("/health", tags=["Health"])
def health_check(db: Session = Depends(get_db)) -> dict:
    """Check API availability and MySQL database connectivity."""

    try:
        db.execute(text("SELECT 1"))

    except SQLAlchemyError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="MySQL database connection failed",
        )

    return {
        "status": "ok",
        "database": "connected",
        "database_engine": "MySQL",
    }
