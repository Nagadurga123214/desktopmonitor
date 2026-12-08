import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import Base, engine
from sqlalchemy import inspect

inspector = inspect(engine)
mismatches = []

for table in Base.metadata.tables.values():
    table_name = table.name
    db_columns = {
        col["name"]: col
        for col in inspector.get_columns(table_name)
    }

    print(f"\n{'=' * 60}")
    print(f"TABLE: {table_name}")

    for model_col in table.columns:
        db_col = db_columns[model_col.name]

        model_nullable = model_col.nullable
        db_nullable = db_col["nullable"]

        print(
            f"{model_col.name}: "
            f"MODEL_TYPE={model_col.type}, "
            f"DB_TYPE={db_col['type']}, "
            f"MODEL_NULLABLE={model_nullable}, "
            f"DB_NULLABLE={db_nullable}"
        )

        if model_nullable != db_nullable:
            mismatches.append(
                f"{table_name}.{model_col.name}: "
                f"nullable mismatch"
            )

print("\n" + "=" * 60)

if mismatches:
    print("NULLABILITY MISMATCHES:")
    for item in mismatches:
        print(item)
else:
    print("NULLABILITY CHECK: PASSED")