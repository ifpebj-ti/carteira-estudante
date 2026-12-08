import datetime
import uuid
from dataclasses import dataclass
from enum import StrEnum

import jwt
from fastapi import HTTPException, status

from app.core.config import settings


class QrTokenType(StrEnum):
    """Supported QR Code token modes."""

    DYNAMIC = "dynamic"
    PRINTED = "printed"


@dataclass(frozen=True)
class DecodedQrToken:
    """Validated claims extracted from a signed QR Code JWT."""

    person_id: int
    token_type: QrTokenType
    jti: str | None = None
    expires_at: datetime.datetime | None = None
    card_version: int | None = None


def generate_qr_token(person_id: int) -> str:
    """Generate a short-lived single-use dynamic QR token with a unique JTI."""
    expire = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(
        seconds=settings.QR_CODE_EXPIRE_SECONDS
    )
    to_encode = {
        "sub": str(person_id),
        "exp": expire,
        "typ": QrTokenType.DYNAMIC.value,
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def generate_printed_qr_token(person_id: int, card_version: int) -> str:
    """Generate a reusable printed-card QR token bound to the person's card_version."""
    if (
        isinstance(card_version, bool)
        or not isinstance(card_version, int)
        or card_version < 1
    ):
        raise ValueError("card_version must be a positive integer.")

    to_encode = {
        "sub": str(person_id),
        "typ": QrTokenType.PRINTED.value,
        "cv": card_version,
    }
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def _invalid_payload_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Invalid QR Code payload.",
    )


def _forged_token_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Forged or invalid QR Code.",
    )


def decode_qr_token_payload(token: str) -> DecodedQrToken:
    """Decode and validate a signed dynamic or printed QR Code JWT."""
    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM]
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="QR Code expired. Please generate a new one.",
        )
    except jwt.InvalidTokenError:
        raise _forged_token_error()

    # Reject session tokens so login JWTs cannot be replayed as QR credentials.
    if (
        payload.get("account_type") is not None
        or payload.get("role") is not None
        or payload.get("perfil") is not None
    ):
        raise _forged_token_error()

    subject = payload.get("sub")
    if subject is None:
        raise _invalid_payload_error()
    try:
        person_id = int(subject)
    except (ValueError, TypeError):
        raise _invalid_payload_error()

    token_type = payload.get("typ")
    if token_type == QrTokenType.DYNAMIC.value:
        jti = payload.get("jti")
        exp_raw = payload.get("exp")
        if (
            not isinstance(jti, str)
            or not jti.strip()
            or isinstance(exp_raw, bool)
            or not isinstance(exp_raw, (int, float))
        ):
            raise _invalid_payload_error()
        expires_at = datetime.datetime.fromtimestamp(exp_raw, tz=datetime.timezone.utc)
        return DecodedQrToken(
            person_id=person_id,
            token_type=QrTokenType.DYNAMIC,
            jti=jti.strip(),
            expires_at=expires_at,
        )

    if token_type == QrTokenType.PRINTED.value:
        card_version = payload.get("cv")
        if (
            isinstance(card_version, bool)
            or not isinstance(card_version, int)
            or card_version < 1
        ):
            raise _invalid_payload_error()
        return DecodedQrToken(
            person_id=person_id,
            token_type=QrTokenType.PRINTED,
            card_version=card_version,
        )

    raise _forged_token_error()


def decode_qr_token(token: str) -> int:
    """Decode a QR token and return only the authenticated person_id."""
    return decode_qr_token_payload(token).person_id
