from sqlalchemy import Column, DateTime, Integer, String
from sqlalchemy.sql import func

from app.core.database import Base


class UsedQrToken(Base):
    """Store consumed dynamic QR JTIs until expiration to prevent replay attacks."""

    __tablename__ = "used_qr_tokens"

    jti = Column(String(64), primary_key=True)
    pessoa_id = Column(Integer, nullable=False, index=True)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    used_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
