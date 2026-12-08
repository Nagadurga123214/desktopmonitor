import sys
from getpass import getpass
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import SessionLocal
from app.models import User
from app.security import hash_password
password = getpass("Enter new admin password: ")
confirm = getpass("Confirm new admin password: ")
if password != confirm:
    raise SystemExit("Passwords do not match.")
if len(password) < 8 or len(password.encode("utf-8")) > 72:
    raise SystemExit("Password must be at least 8 characters and no more than 72 UTF-8 bytes.")
db = SessionLocal()
try:
    user = db.query(User).filter(
        User.email == "admin@technomold.com"
    ).first()
    if not user:
        raise SystemExit("Admin account not found.")
    user.password_hash = hash_password(password)
    user.must_change_password = False
    db.commit()
    print("Admin password reset successfully.")
except Exception:
    db.rollback()
    raise
finally:
    db.close()
