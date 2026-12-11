from sqlalchemy import CheckConstraint, Column, DateTime, Index, Integer, String
from sqlalchemy.sql import func

from app.core.database import Base


class PasswordResetToken(Base):
    """Store SHA-256 hashes of short-lived single-use password reset tokens."""

    __tablename__ = "password_reset_tokens"

    id = Column(Integer, primary_key=True, index=True)
    token_hash = Column(String(64), unique=True, index=True, nullable=False)
    account_type = Column(String(20), nullable=False)
    user_id = Column(Integer, index=True, nullable=False)
    expires_at = Column(DateTime(timezone=True), index=True, nullable=False)
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        CheckConstraint(
            "account_type IN ('operador', 'pessoa')",
            name="ck_password_reset_tokens_account_type",
        ),
        Index("ix_password_reset_tokens_account", "account_type", "user_id"),
    )
