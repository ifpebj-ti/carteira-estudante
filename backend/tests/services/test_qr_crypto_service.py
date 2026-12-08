import time

import jwt
import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.services.qr_crypto_service import (
    QrTokenType,
    decode_qr_token,
    decode_qr_token_payload,
    generate_printed_qr_token,
    generate_qr_token,
)


def test_decode_qr_token_returns_person_id_for_valid_generated_token():
    person_id = 123
    token = generate_qr_token(person_id)
    assert token is not None

    decoded_id = decode_qr_token(token)
    assert decoded_id == person_id


def test_decode_qr_token_raises_401_when_token_signature_is_invalid():
    with pytest.raises(HTTPException) as excinfo:
        decode_qr_token("invalid.token.string")

    assert excinfo.value.status_code == 401
    assert excinfo.value.detail == "Forged or invalid QR Code."


def test_decode_qr_token_raises_401_when_token_is_expired(monkeypatch):
    # Temporarily set the expiration time to -1 seconds to guarantee expiration
    monkeypatch.setattr(settings, "QR_CODE_EXPIRE_SECONDS", -1)

    person_id = 456
    token = generate_qr_token(person_id)

    time.sleep(0.1)

    with pytest.raises(HTTPException) as excinfo:
        decode_qr_token(token)

    assert excinfo.value.status_code == 401
    assert excinfo.value.detail == "QR Code expired. Please generate a new one."


def test_decode_qr_token_raises_400_when_sub_claim_is_missing():
    token_without_sub = jwt.encode(
        {"exp": int(time.time()) + 60},
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )

    with pytest.raises(HTTPException) as excinfo:
        decode_qr_token(token_without_sub)

    assert excinfo.value.status_code == 400
    assert excinfo.value.detail == "Invalid QR Code payload."


def test_generate_qr_token_embeds_dynamic_type_and_unique_jti():
    token_one = generate_qr_token(123)
    token_two = generate_qr_token(123)

    decoded_one = decode_qr_token_payload(token_one)
    decoded_two = decode_qr_token_payload(token_two)

    assert decoded_one.person_id == 123
    assert decoded_one.token_type == QrTokenType.DYNAMIC
    assert decoded_one.jti
    assert decoded_one.expires_at is not None
    assert decoded_one.card_version is None
    assert decoded_one.jti != decoded_two.jti


def test_generate_printed_qr_token_embeds_printed_type_card_version_without_exp():
    token = generate_printed_qr_token(person_id=321, card_version=2)
    raw_payload = jwt.decode(
        token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM]
    )
    decoded = decode_qr_token_payload(token)

    assert "exp" not in raw_payload
    assert decoded.person_id == 321
    assert decoded.token_type == QrTokenType.PRINTED
    assert decoded.card_version == 2
    assert decoded.jti is None
    assert decoded.expires_at is None


def test_generate_printed_qr_token_raises_value_error_for_invalid_card_version():
    for invalid_cv in (0, -1, True):
        with pytest.raises(ValueError, match="card_version"):
            generate_printed_qr_token(person_id=10, card_version=invalid_cv)


def test_decode_qr_token_payload_rejects_malformed_types_and_missing_claims():
    bad_sub_token = jwt.encode(
        {
            "sub": "abc",
            "typ": "dynamic",
            "jti": "j1",
            "exp": int(time.time()) + 60,
        },
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )
    with pytest.raises(HTTPException) as excinfo:
        decode_qr_token_payload(bad_sub_token)
    assert excinfo.value.status_code == 400

    non_str_sub_token = jwt.encode(
        {
            "sub": 123,
            "typ": "dynamic",
            "jti": "j1",
            "exp": int(time.time()) + 60,
        },
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )
    with pytest.raises(HTTPException) as excinfo:
        decode_qr_token_payload(non_str_sub_token)
    assert excinfo.value.status_code == 401

    for bad_dynamic in (
        {"sub": "1", "typ": "dynamic", "exp": int(time.time()) + 60},
        {"sub": "1", "typ": "dynamic", "jti": "   ", "exp": int(time.time()) + 60},
        {"sub": "1", "typ": "dynamic", "jti": "jti-no-exp"},
    ):
        token = jwt.encode(
            bad_dynamic, settings.SECRET_KEY, algorithm=settings.ALGORITHM
        )
        with pytest.raises(HTTPException) as excinfo:
            decode_qr_token_payload(token)
        assert excinfo.value.status_code == 400

    for bad_printed in (
        {"sub": "1", "typ": "printed"},
        {"sub": "1", "typ": "printed", "cv": 0},
        {"sub": "1", "typ": "printed", "cv": True},
    ):
        token = jwt.encode(
            bad_printed, settings.SECRET_KEY, algorithm=settings.ALGORITHM
        )
        with pytest.raises(HTTPException) as excinfo:
            decode_qr_token_payload(token)
        assert excinfo.value.status_code == 400

    for bad_typ_payload in (
        {"sub": "1", "exp": int(time.time()) + 60},
        {"sub": "1", "typ": "legacy", "exp": int(time.time()) + 60},
    ):
        token = jwt.encode(
            bad_typ_payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM
        )
        with pytest.raises(HTTPException) as excinfo:
            decode_qr_token_payload(token)
        assert excinfo.value.status_code == 401
        assert excinfo.value.detail == "Forged or invalid QR Code."
