import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import text
from app.database import engine

query = """
SELECT
    COLUMN_NAME,
    COLUMN_TYPE,
    IS_NULLABLE,
    COLUMN_DEFAULT,
    EXTRA
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
AND TABLE_NAME = 'users'
AND COLUMN_NAME IN (
    'id',
    'created_at',
    'updated_at',
    'approved_at',
    'role',
    'account_status',
    'is_active',
    'must_change_password'
)
ORDER BY ORDINAL_POSITION
"""

with engine.connect() as connection:
    result = connection.execute(text(query))

    for row in result:
        print(dict(row._mapping))