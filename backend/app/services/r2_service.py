"""Screenshot storage service supporting Cloudflare R2 and secure local backend storage."""

import base64
import binascii
import logging
import os
from pathlib import Path
from typing import Optional

from fastapi import HTTPException, status

logger = logging.getLogger(__name__)

BACKEND_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_STORAGE_ROOT = (BACKEND_ROOT / "storage" / "screenshots").resolve()
DEFAULT_AVATAR_ROOT = (BACKEND_ROOT / "storage" / "avatars").resolve()
MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024  # 5 MB safety limit
MAX_AVATAR_BYTES = 2 * 1024 * 1024  # 2 MB safety limit


def _get_storage_root() -> Path:
    custom = os.getenv("SCREENSHOT_STORAGE_DIR", "").strip()
    root = Path(custom).resolve() if custom else DEFAULT_STORAGE_ROOT
    root.mkdir(parents=True, exist_ok=True)
    return root


def _get_avatar_root() -> Path:
    custom = os.getenv("AVATAR_STORAGE_DIR", "").strip()
    root = Path(custom).resolve() if custom else DEFAULT_AVATAR_ROOT
    root.mkdir(parents=True, exist_ok=True)
    return root


def get_r2_config() -> dict:
    """Return Cloudflare R2 configuration strictly on the backend."""
    endpoint = os.getenv("R2_ENDPOINT", "").strip()
    account_id = os.getenv("R2_ACCOUNT_ID", "").strip()
    if not endpoint and account_id:
        endpoint = f"https://{account_id}.r2.cloudflarestorage.com"

    access_key = os.getenv("R2_ACCESS_KEY_ID", "").strip()
    secret_key = os.getenv("R2_SECRET_ACCESS_KEY", "").strip()
    bucket = os.getenv("R2_BUCKET", "").strip()
    prefix = os.getenv("R2_KEY_PREFIX", "screenshots").strip().strip("/")

    return {
        "endpoint": endpoint,
        "access_key": access_key,
        "secret_key": secret_key,
        "bucket": bucket,
        "prefix": prefix or "screenshots",
    }


def is_r2_configured() -> bool:
    """Check whether Cloudflare R2 credentials and boto3 are available."""
    cfg = get_r2_config()
    if not (cfg["endpoint"] and cfg["access_key"] and cfg["secret_key"] and cfg["bucket"]):
        return False
    try:
        import boto3  # noqa: F401
        return True
    except ImportError:
        logger.warning("R2 environment variables set, but boto3 is not installed; falling back to local storage.")
        return False


def _get_r2_client():
    import boto3
    from botocore.config import Config

    cfg = get_r2_config()
    return boto3.client(
        "s3",
        endpoint_url=cfg["endpoint"],
        aws_access_key_id=cfg["access_key"],
        aws_secret_access_key=cfg["secret_key"],
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )


def decode_and_validate_image(image_base64: str) -> tuple[bytes, str, str]:
    """Decode base64 image and verify JPEG/PNG magic bytes and size limit."""
    if not isinstance(image_base64, str) or not image_base64.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Screenshot image payload is required.",
        )

    payload = image_base64.strip()
    if payload.startswith("data:") and "," in payload:
        payload = payload.split(",", 1)[1].strip()

    try:
        raw = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Invalid base64 screenshot payload.",
        )

    if not raw:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Screenshot payload cannot be empty.",
        )

    if len(raw) > MAX_SCREENSHOT_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Screenshot exceeds maximum allowed size (5 MB).",
        )

    if raw.startswith(b"\xff\xd8\xff"):
        return raw, "jpg", "image/jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return raw, "png", "image/png"

    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail="Unsupported screenshot image format. Only JPEG and PNG are permitted.",
    )


def _safe_local_path(rel_path: str, root: Optional[Path] = None) -> Path:
    clean = (rel_path or "").replace("\\", "/").lstrip("/")
    if not clean or ".." in Path(clean).parts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid screenshot file path.",
        )
    base_root = root if root is not None else _get_storage_root()
    candidate = (base_root / clean).resolve()
    if not candidate.is_relative_to(base_root):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Screenshot path escapes storage root.",
        )
    return candidate


def upload_screenshot_bytes(
    employee_id: str,
    filename: str,
    data: bytes,
    content_type: str,
) -> tuple[str, str]:
    """
    Store screenshot image bytes in Cloudflare R2 (when configured) or secure local storage.

    Returns (stored_file_path, storage_provider).
    """
    safe_emp = "".join(ch for ch in str(employee_id) if ch.isalnum() or ch in ("-", "_"))
    safe_name = os.path.basename(filename)
    if not safe_emp or not safe_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid screenshot storage identifier.",
        )

    rel_key = f"{safe_emp}/{safe_name}"

    if is_r2_configured():
        cfg = get_r2_config()
        object_key = f"{cfg['prefix']}/{rel_key}"
        try:
            client = _get_r2_client()
            client.put_object(
                Bucket=cfg["bucket"],
                Key=object_key,
                Body=data,
                ContentType=content_type,
            )
            return f"r2://{object_key}", "cloudflare_r2"
        except Exception as exc:
            logger.exception("Cloudflare R2 upload failed")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to store screenshot in object storage.",
            ) from exc

    target = _safe_local_path(rel_key)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return rel_key, "local_secure"


def read_screenshot_bytes(file_path: str) -> tuple[bytes, str]:
    """Read screenshot bytes from Cloudflare R2 or secure local backend storage."""
    if not file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screenshot file path missing.",
        )

    if file_path.startswith("r2://"):
        if not is_r2_configured():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Cloudflare R2 storage is not configured on this server.",
            )
        cfg = get_r2_config()
        object_key = file_path[len("r2://"):]
        try:
            client = _get_r2_client()
            resp = client.get_object(Bucket=cfg["bucket"], Key=object_key)
            raw = resp["Body"].read()
            ctype = resp.get("ContentType") or (
                "image/png" if object_key.lower().endswith(".png") else "image/jpeg"
            )
            return raw, ctype
        except Exception as exc:
            logger.warning("R2 screenshot read failed for key=%s: %s", object_key, exc)
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Screenshot image not found in object storage.",
            ) from exc

    local_file = _safe_local_path(file_path)
    if not local_file.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screenshot image file not found.",
        )

    raw = local_file.read_bytes()
    ctype = "image/png" if local_file.suffix.lower() == ".png" else "image/jpeg"
    return raw, ctype


def get_storage_status(db=None) -> dict:
    """Return active storage backend and unified screenshot retention configuration (no secrets)."""
    retention_days = None
    if db is not None:
        try:
            from app.models import MonitorSettings
            ms = db.query(MonitorSettings).filter(MonitorSettings.id == 1).first()
            if ms and ms.screenshot_retention_days:
                retention_days = max(1, int(ms.screenshot_retention_days))
        except Exception:
            retention_days = None

    if retention_days is None:
        retention_raw = os.getenv("SCREENSHOT_RETENTION_DAYS", "30").strip()
        try:
            retention_days = max(1, int(retention_raw))
        except ValueError:
            retention_days = 30

    return {
        "provider": "cloudflare_r2" if is_r2_configured() else "local_secure",
        "retention_days": retention_days,
    }


def _safe_avatar_user_key(user_id: str) -> str:
    safe_uid = "".join(ch for ch in str(user_id) if ch.isalnum() or ch in ("-", "_"))
    if not safe_uid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid user identifier for avatar storage.",
        )
    return safe_uid


def store_avatar_bytes(user_id: str, data: bytes, ext: str, content_type: str) -> str:
    """Persist user avatar bytes to Cloudflare R2 or secure local backend storage."""
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Avatar image must be smaller than 2 MB.",
        )

    safe_uid = _safe_avatar_user_key(user_id)
    rel_key = f"{safe_uid}/avatar.{ext}"

    if is_r2_configured():
        cfg = get_r2_config()
        object_key = f"avatars/{rel_key}"
        try:
            client = _get_r2_client()
            client.put_object(
                Bucket=cfg["bucket"],
                Key=object_key,
                Body=data,
                ContentType=content_type,
            )
            return f"r2://{object_key}"
        except Exception as exc:
            logger.exception("Cloudflare R2 avatar upload failed")
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to store profile avatar.",
            ) from exc

    avatar_root = _get_avatar_root()
    for stale_ext in ("jpg", "png"):
        stale_file = _safe_local_path(f"{safe_uid}/avatar.{stale_ext}", avatar_root)
        if stale_file.is_file() and stale_ext != ext:
            stale_file.unlink(missing_ok=True)

    target = _safe_local_path(rel_key, avatar_root)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return rel_key


def read_avatar_bytes(user_id: str) -> tuple[bytes, str]:
    """Read stored user avatar bytes from local storage or Cloudflare R2."""
    safe_uid = _safe_avatar_user_key(user_id)
    avatar_root = _get_avatar_root()

    for ext, media_type in (("jpg", "image/jpeg"), ("png", "image/png")):
        local_file = _safe_local_path(f"{safe_uid}/avatar.{ext}", avatar_root)
        if local_file.is_file():
            return local_file.read_bytes(), media_type

    if is_r2_configured():
        cfg = get_r2_config()
        client = _get_r2_client()
        for ext, media_type in (("jpg", "image/jpeg"), ("png", "image/png")):
            try:
                resp = client.get_object(Bucket=cfg["bucket"], Key=f"avatars/{safe_uid}/avatar.{ext}")
                return resp["Body"].read(), media_type
            except Exception:
                continue

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Avatar image not found.",
    )


def delete_avatar_bytes(user_id: str) -> None:
    """Remove any stored avatar files for the given user."""
    safe_uid = _safe_avatar_user_key(user_id)
    avatar_root = _get_avatar_root()
    for ext in ("jpg", "png"):
        local_file = _safe_local_path(f"{safe_uid}/avatar.{ext}", avatar_root)
        local_file.unlink(missing_ok=True)

    if is_r2_configured():
        cfg = get_r2_config()
        client = _get_r2_client()
        for ext in ("jpg", "png"):
            try:
                client.delete_object(Bucket=cfg["bucket"], Key=f"avatars/{safe_uid}/avatar.{ext}")
            except Exception:
                pass
