
"""Create the initial administrator in the existing MySQL database.

Run from the backend directory:
    .\venv311\Scripts\python.exe -m app.seed
"""

from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError

from app.config import settings
from app.database import SessionLocal
from app.models import User
from app.security import hash_password
from app.services.settings_service import get_monitor_settings


def seed_admin() -> None:
    """Create the initial admin if no matching account exists."""

    settings.validate()

    admin_email = settings.ADMIN_EMAIL.strip().lower()
    admin_employee_code = "ADMIN001"
    admin_password = settings.ADMIN_PASSWORD

    if not admin_email or "@" not in admin_email:
        raise ValueError("A valid ADMIN_EMAIL is required in .env")

    if len(admin_password) < 8:
        raise ValueError("ADMIN_PASSWORD must contain at least 8 characters.")

    if len(admin_password.encode("utf-8")) > 72:
        raise ValueError("ADMIN_PASSWORD cannot exceed 72 UTF-8 bytes.")

    db = SessionLocal()

    try:
        existing_admin = (
            db.query(User)
            .filter(
                or_(
                    func.lower(User.email) == admin_email,
                    func.lower(User.employee_code) == admin_employee_code.lower(),
                )
            )
            .first()
        )

        if existing_admin:
            print("An account with this admin email or employee code already exists.")
            get_monitor_settings(db)
            print("Verified global monitoring settings record.")
            return

        admin_user = User(
            employee_code=admin_employee_code,
            full_name="System Admin",
            email=admin_email,
            phone=None,
            avatar_url=None,
            designation="Administrator",
            department="Administration",
            role="admin",
            password_hash=hash_password(admin_password),
            must_change_password=True,
            account_status="approved",
            is_active=True,
            approved_by=None,
        )

        db.add(admin_user)
        db.commit()
        db.refresh(admin_user)
        get_monitor_settings(db)

        print("Initial administrator created successfully.")
        print("Employee code:", admin_user.employee_code)
        print("Email:", admin_user.email)
        print("Role:", admin_user.role)
        print("Account status:", admin_user.account_status)
        print("Active:", admin_user.is_active)
        print("Must change password:", admin_user.must_change_password)
        print("User ID:", admin_user.id)

    except IntegrityError:
        db.rollback()
        print("Admin creation failed: a duplicate or database constraint was detected.")
        raise

    except Exception:
        db.rollback()
        raise

    finally:
        db.close()


if __name__ == "__main__":
    seed_admin()
