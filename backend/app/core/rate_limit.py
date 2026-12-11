from fastapi import Request, status
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.core.config import settings

limiter = Limiter(key_func=get_remote_address, enabled=settings.RATE_LIMIT_ENABLED)


def get_auth_rate_limit() -> str:
    return settings.RATE_LIMIT_AUTH


def get_person_read_rate_limit() -> str:
    return settings.RATE_LIMIT_PERSON_READ


def get_password_recovery_rate_limit() -> str:
    return settings.RATE_LIMIT_PASSWORD_RECOVERY


def rate_limit_exceeded_handler(
    _request: Request,
    _exc: RateLimitExceeded,
) -> JSONResponse:
    """Return a standardized HTTP 429 response when a rate limit is exceeded."""
    return JSONResponse(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        content={"detail": "Muitas requisições. Tente novamente em instantes."},
    )
