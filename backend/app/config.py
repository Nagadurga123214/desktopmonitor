
"""Application configuration loaded from backend/.env."""

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = BASE_DIR / ".env"

load_dotenv(dotenv_path=ENV_PATH)


class Settings:
    """Application settings."""

    DATABASE_URL: str = os.getenv("DATABASE_URL", "")

    JWT_SECRET: str = os.getenv("JWT_SECRET", "")

    JWT_EXPIRE_MINUTES: int = int(
        os.getenv("JWT_EXPIRE_MINUTES", "480")
    )

    FRONTEND_ORIGIN: str = os.getenv(
        "FRONTEND_ORIGIN",
        "http://localhost:5173"
    )

    ADMIN_EMAIL: str = os.getenv("ADMIN_EMAIL", "")

    ADMIN_PASSWORD: str = os.getenv("ADMIN_PASSWORD", "")

    AUTO_CLOSE_THRESHOLD_HOURS: int = int(
        os.getenv("AUTO_CLOSE_THRESHOLD_HOURS", "14")
    )

    AUTO_CLOSE_CREDIT_HOURS: int = int(
        os.getenv("AUTO_CLOSE_CREDIT_HOURS", "9")
    )

    def validate(self):
        """Validate required configuration."""

        if not self.DATABASE_URL:
            raise ValueError("DATABASE_URL is missing in backend/.env")

        if not self.DATABASE_URL.startswith("mysql+pymysql://"):
            raise ValueError(
                "DATABASE_URL must use mysql+pymysql://"
            )

        if not self.JWT_SECRET or len(self.JWT_SECRET) < 32:
            raise ValueError(
                "JWT_SECRET must contain at least 32 characters"
            )

        if self.AUTO_CLOSE_THRESHOLD_HOURS <= 0:
            raise ValueError(
                "AUTO_CLOSE_THRESHOLD_HOURS must be greater than 0"
            )

        if (
            self.AUTO_CLOSE_CREDIT_HOURS <= 0
            or self.AUTO_CLOSE_CREDIT_HOURS > self.AUTO_CLOSE_THRESHOLD_HOURS
        ):
            raise ValueError(
                "AUTO_CLOSE_CREDIT_HOURS must be between 1 and AUTO_CLOSE_THRESHOLD_HOURS"
            )


settings = Settings()
