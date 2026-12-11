import datetime
import itertools
import logging
import secrets
import smtplib
from unittest.mock import MagicMock

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.security import get_password_hash
from app.models.enums import PerfilOperador, TipoVinculo
from app.models.password_reset_token import PasswordResetToken
from app.models.pessoa import Pessoa
from app.models.usuario import UsuarioSistema
from app.services.password_reset_service import (
    ACCOUNT_TYPE_OPERATOR,
    ACCOUNT_TYPE_PERSON,
    consume_password_reset_token,
    create_password_reset_token,
    hash_reset_token,
    resolve_account_by_identifier,
    send_password_reset_notification,
)

SAMPLE_INITIAL_CREDENTIAL = "Initial#Pass1"
SAMPLE_NEW_CREDENTIAL = "Updated#Pass2"
SAMPLE_WRONG_CREDENTIAL = "Wrong#Pass9"
_TEST_SEQ = itertools.count(9500)


def _next_id() -> int:
    return next(_TEST_SEQ)


def _make_valid_cpf(seed_num: int) -> str:
    base_val = 400000000 + seed_num * 97
    digits = [int(c) for c in f"{base_val:09d}"]
    if len(set(digits)) == 1:
        digits[0] = (digits[0] + 1) % 10
    first_r = sum(digits[i] * (10 - i) for i in range(9)) % 11
    digits.append(0 if first_r < 2 else 11 - first_r)
    second_r = sum(digits[i] * (11 - i) for i in range(10)) % 11
    digits.append(0 if second_r < 2 else 11 - second_r)
    return "".join(str(d) for d in digits)


def _create_operator(
    db_session: Session,
    *,
    name: str,
    login: str | None = None,
    password_hash: str,
    role: PerfilOperador = PerfilOperador.ADMIN,
    is_active: bool = True,
    deleted_at: datetime.datetime | None = None,
) -> UsuarioSistema:
    seq = _next_id()
    resolved_login = login if login is not None else f"pwd_op_{seq}@ifpe.edu.br"
    db_session.execute(
        text(
            "SELECT setval("
            "pg_get_serial_sequence('usuarios_sistema', 'id'), "
            "COALESCE((SELECT MAX(id) FROM usuarios_sistema), 1), "
            "(SELECT EXISTS(SELECT 1 FROM usuarios_sistema))"
            ")"
        )
    )
    operator = UsuarioSistema(
        nome=name,
        login=resolved_login,
        senha_hash=password_hash,
        perfil=role,
        status=is_active,
        deleted_at=deleted_at,
    )
    db_session.add(operator)
    db_session.commit()
    db_session.refresh(operator)
    return operator


def _create_person(
    db_session: Session,
    *,
    name: str,
    password_hash: str | None,
    email: str | None = None,
    include_email: bool = True,
    is_active: bool = True,
    deleted_at: datetime.datetime | None = None,
) -> Pessoa:
    seq = _next_id()
    resolved_email = (
        email
        if email is not None
        else (f"pwd_student_{seq}@discente.ifpe.edu.br" if include_email else None)
    )
    db_session.execute(
        text(
            "SELECT setval("
            "pg_get_serial_sequence('pessoas', 'id'), "
            "COALESCE((SELECT MAX(id) FROM pessoas), 1), "
            "(SELECT EXISTS(SELECT 1 FROM pessoas))"
            ")"
        )
    )
    person = Pessoa(
        nome=name,
        cpf=_make_valid_cpf(seq),
        matricula=f"20261PWD{seq:04d}",
        email=resolved_email,
        senha_hash=password_hash,
        tipo_vinculo=TipoVinculo.ALUNO,
        curso="Engenharia de Software",
        status=is_active,
        deleted_at=deleted_at,
    )
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)
    return person


def _login_bearer(client: TestClient, login_url: str, identifier: str) -> str:
    login_response = client.post(
        login_url,
        json={"login": identifier, "senha": SAMPLE_INITIAL_CREDENTIAL},
    )
    assert login_response.status_code == status.HTTP_200_OK
    return login_response.json()["access_token"]


def test_change_password_updates_person_hash_revokes_previous_jwt_and_allows_new_login(
    client: TestClient, db_session: Session
):
    person = _create_person(
        db_session,
        name="Aluno Troca Senha",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    bearer_value = _login_bearer(client, "/api/v1/auth/pessoa/login", person.matricula)
    headers = {"Authorization": f"Bearer {bearer_value}"}

    change_response = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={
            "current_password": SAMPLE_INITIAL_CREDENTIAL,
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert change_response.status_code == status.HTTP_200_OK
    assert "Senha alterada" in change_response.json()["message"]

    db_session.refresh(person)
    assert person.token_version == 1

    old_session_response = client.get("/api/v1/auth/pessoa/me", headers=headers)
    assert old_session_response.status_code == status.HTTP_401_UNAUTHORIZED

    old_login_response = client.post(
        "/api/v1/auth/pessoa/login",
        json={"login": person.matricula, "senha": SAMPLE_INITIAL_CREDENTIAL},
    )
    assert old_login_response.status_code == status.HTTP_401_UNAUTHORIZED

    new_login_response = client.post(
        "/api/v1/auth/pessoa/login",
        json={"login": person.matricula, "senha": SAMPLE_NEW_CREDENTIAL},
    )
    assert new_login_response.status_code == status.HTTP_200_OK


def test_change_password_updates_operator_hash_and_revokes_previous_jwt(
    client: TestClient, db_session: Session
):
    operator = _create_operator(
        db_session,
        name="Admin Troca Senha",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    bearer_value = _login_bearer(client, "/api/v1/auth/login", operator.login)
    headers = {"Authorization": f"Bearer {bearer_value}"}

    change_response = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={
            "current_password": SAMPLE_INITIAL_CREDENTIAL,
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert change_response.status_code == status.HTTP_200_OK

    db_session.refresh(operator)
    assert operator.token_version == 1

    old_me_response = client.get("/api/v1/auth/me", headers=headers)
    assert old_me_response.status_code == status.HTTP_401_UNAUTHORIZED


def test_change_password_returns_400_when_current_password_is_incorrect(
    client: TestClient, db_session: Session
):
    person = _create_person(
        db_session,
        name="Aluno Senha Errada",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    bearer_value = _login_bearer(client, "/api/v1/auth/pessoa/login", person.matricula)
    headers = {"Authorization": f"Bearer {bearer_value}"}

    response = client.post(
        "/api/v1/auth/change-password",
        headers=headers,
        json={
            "current_password": SAMPLE_WRONG_CREDENTIAL,
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert response.status_code == status.HTTP_400_BAD_REQUEST
    assert response.json()["detail"] == "Senha atual incorreta."

    db_session.refresh(person)
    assert person.token_version == 0


@pytest.mark.parametrize(
    "weak_candidate",
    [
        "Short1!",
        "nouppercase1!",
        "NOLOWERCASE1!",
        "NoDigitsHere!",
        "NoSpecial123",
        "A" * 70 + "a1!",
        SAMPLE_INITIAL_CREDENTIAL,
    ],
)
def test_change_password_returns_422_for_weak_or_reused_password(
    client: TestClient, db_session: Session, weak_candidate: str
):
    person = _create_person(
        db_session,
        name="Aluno Senha Fraca",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    bearer_value = _login_bearer(client, "/api/v1/auth/pessoa/login", person.matricula)

    response = client.post(
        "/api/v1/auth/change-password",
        headers={"Authorization": f"Bearer {bearer_value}"},
        json={
            "current_password": SAMPLE_INITIAL_CREDENTIAL,
            "new_password": weak_candidate,
        },
    )
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_change_password_returns_401_when_unauthenticated(client: TestClient):
    response = client.post(
        "/api/v1/auth/change-password",
        json={
            "current_password": SAMPLE_INITIAL_CREDENTIAL,
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_forgot_password_prevents_enumeration_hashes_token_and_invalidates_prior(
    client: TestClient, db_session: Session, monkeypatch
):
    dispatched: list[tuple[str | None, str, int]] = []

    def fake_dispatch(*, recipient_email, reset_token, expires_minutes):
        dispatched.append((recipient_email, reset_token, expires_minutes))

    monkeypatch.setattr(
        "app.api.routers.auth.send_password_reset_notification",
        fake_dispatch,
    )

    person = _create_person(
        db_session,
        name="Aluno Recuperacao",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    inactive_person = _create_person(
        db_session,
        name="Aluno Inativo",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
        is_active=False,
    )
    operator = _create_operator(
        db_session,
        name="Operador Sem Email",
        login=f"op_sem_email_{_next_id()}",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    inactive_operator = _create_operator(
        db_session,
        name="Operador Inativo",
        login=f"op_inativo_{_next_id()}",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
        is_active=False,
    )

    existing_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": person.email.upper()},
    )
    missing_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": "nao.existe@ifpe.edu.br"},
    )
    inactive_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": inactive_person.matricula},
    )

    assert existing_resp.status_code == status.HTTP_200_OK
    assert existing_resp.json() == missing_resp.json() == inactive_resp.json()
    assert len(dispatched) == 1
    first_email, first_raw_token, _ = dispatched[0]
    assert first_email == person.email

    stored_first = (
        db_session.query(PasswordResetToken)
        .filter(PasswordResetToken.token_hash == hash_reset_token(first_raw_token))
        .first()
    )
    assert stored_first is not None
    assert stored_first.token_hash != first_raw_token
    assert stored_first.account_type == ACCOUNT_TYPE_PERSON
    assert stored_first.user_id == person.id
    assert stored_first.used_at is None

    second_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": person.matricula},
    )
    assert second_resp.status_code == status.HTTP_200_OK
    assert len(dispatched) == 2

    db_session.refresh(stored_first)
    assert stored_first.used_at is not None

    operator_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": operator.login},
    )
    assert operator_resp.status_code == status.HTTP_200_OK
    assert len(dispatched) == 3
    assert dispatched[2][0] is None

    inactive_operator_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": inactive_operator.login},
    )
    assert inactive_operator_resp.status_code == status.HTTP_200_OK
    assert len(dispatched) == 3


def test_forgot_password_returns_429_when_rate_limit_exceeded(
    client: TestClient, monkeypatch
):
    monkeypatch.setattr(settings, "RATE_LIMIT_PASSWORD_RECOVERY", "3/minute")
    limiter.enabled = True
    limiter.reset()

    for _ in range(3):
        response = client.post(
            "/api/v1/auth/forgot-password",
            json={"identifier": "rate.limit@ifpe.edu.br"},
        )
        assert response.status_code == status.HTTP_200_OK

    blocked_response = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": "rate.limit@ifpe.edu.br"},
    )
    assert blocked_response.status_code == status.HTTP_429_TOO_MANY_REQUESTS


def test_reset_password_updates_password_consumes_token_and_revokes_previous_jwt(
    client: TestClient, db_session: Session, monkeypatch
):
    captured_links: list[str] = []

    def fake_dispatch(*, recipient_email, reset_token, expires_minutes):
        captured_links.append(reset_token)

    monkeypatch.setattr(
        "app.api.routers.auth.send_password_reset_notification",
        fake_dispatch,
    )

    person = _create_person(
        db_session,
        name="Aluno Reset",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    old_bearer = _login_bearer(client, "/api/v1/auth/pessoa/login", person.matricula)

    forgot_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": person.matricula},
    )
    assert forgot_resp.status_code == status.HTTP_200_OK
    raw_reset_token = captured_links[-1]

    reset_resp = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_reset_token,
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert reset_resp.status_code == status.HTTP_200_OK
    assert "Senha redefinida" in reset_resp.json()["message"]

    db_session.refresh(person)
    assert person.token_version == 1

    old_jwt_resp = client.get(
        "/api/v1/auth/pessoa/me",
        headers={"Authorization": f"Bearer {old_bearer}"},
    )
    assert old_jwt_resp.status_code == status.HTTP_401_UNAUTHORIZED

    login_new_resp = client.post(
        "/api/v1/auth/pessoa/login",
        json={"login": person.matricula, "senha": SAMPLE_NEW_CREDENTIAL},
    )
    assert login_new_resp.status_code == status.HTTP_200_OK

    reuse_resp = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": raw_reset_token,
            "new_password": "Another#Pass3",
        },
    )
    assert reuse_resp.status_code == status.HTTP_400_BAD_REQUEST


def test_reset_password_updates_operator_and_revokes_previous_jwt(
    client: TestClient, db_session: Session, monkeypatch
):
    captured_values: list[str] = []

    def fake_dispatch(*, recipient_email, reset_token, expires_minutes):
        captured_values.append(reset_token)

    monkeypatch.setattr(
        "app.api.routers.auth.send_password_reset_notification",
        fake_dispatch,
    )

    operator = _create_operator(
        db_session,
        name="Operador Reset",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    old_bearer = _login_bearer(client, "/api/v1/auth/login", operator.login)

    client.post("/api/v1/auth/forgot-password", json={"identifier": operator.login})
    reset_resp = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": captured_values[-1],
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert reset_resp.status_code == status.HTTP_200_OK

    db_session.refresh(operator)
    assert operator.token_version == 1
    assert (
        client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {old_bearer}"},
        ).status_code
        == status.HTTP_401_UNAUTHORIZED
    )


def test_reset_password_returns_400_for_expired_missing_or_inactive_owner_tokens(
    client: TestClient, db_session: Session
):
    nonexistent_resp = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": "nonexistent-recovery-value",
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert nonexistent_resp.status_code == status.HTTP_400_BAD_REQUEST

    person = _create_person(
        db_session,
        name="Aluno Expirado",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    expired_raw = "expired-recovery-value"
    db_session.add(
        PasswordResetToken(
            token_hash=hash_reset_token(expired_raw),
            account_type=ACCOUNT_TYPE_PERSON,
            user_id=person.id,
            expires_at=datetime.datetime.now(datetime.timezone.utc)
            - datetime.timedelta(minutes=5),
        )
    )
    db_session.commit()

    expired_resp = client.post(
        "/api/v1/auth/reset-password",
        json={"token": expired_raw, "new_password": SAMPLE_NEW_CREDENTIAL},
    )
    assert expired_resp.status_code == status.HTTP_400_BAD_REQUEST

    deactivated_raw = "inactive-owner-recovery-value"
    person.status = False
    db_session.add(
        PasswordResetToken(
            token_hash=hash_reset_token(deactivated_raw),
            account_type=ACCOUNT_TYPE_PERSON,
            user_id=person.id,
            expires_at=datetime.datetime.now(datetime.timezone.utc)
            + datetime.timedelta(minutes=15),
        )
    )
    db_session.commit()

    deactivated_resp = client.post(
        "/api/v1/auth/reset-password",
        json={"token": deactivated_raw, "new_password": SAMPLE_NEW_CREDENTIAL},
    )
    assert deactivated_resp.status_code == status.HTTP_400_BAD_REQUEST


def test_reset_password_returns_422_for_blank_fields_and_429_on_rate_limit(
    client: TestClient, monkeypatch
):
    blank_resp = client.post(
        "/api/v1/auth/reset-password",
        json={"token": "   ", "new_password": SAMPLE_NEW_CREDENTIAL},
    )
    assert blank_resp.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    blank_forgot = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": "   "},
    )
    assert blank_forgot.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    monkeypatch.setattr(settings, "RATE_LIMIT_PASSWORD_RECOVERY", "2/minute")
    limiter.enabled = True
    limiter.reset()

    for _ in range(2):
        res = client.post(
            "/api/v1/auth/reset-password",
            json={"token": "invalid-rate-limit", "new_password": SAMPLE_NEW_CREDENTIAL},
        )
        assert res.status_code == status.HTTP_400_BAD_REQUEST

    blocked = client.post(
        "/api/v1/auth/reset-password",
        json={"token": "invalid-rate-limit", "new_password": SAMPLE_NEW_CREDENTIAL},
    )
    assert blocked.status_code == status.HTTP_429_TOO_MANY_REQUESTS


def test_password_reset_service_smtp_dispatch_and_production_fallback(
    db_session: Session, monkeypatch, caplog
):
    assert resolve_account_by_identifier(db_session, "   ") is None
    with pytest.raises(Exception):
        consume_password_reset_token(db_session, "   ")

    smtp_client = MagicMock()
    smtp_factory = MagicMock()
    smtp_factory.return_value.__enter__.return_value = smtp_client
    monkeypatch.setattr(smtplib, "SMTP", smtp_factory)
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.org")
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_USE_TLS", True)
    monkeypatch.setattr(settings, "SMTP_USERNAME", "mailer@example.org")
    generated_smtp_cred = secrets.token_urlsafe(12)
    monkeypatch.setattr(settings, "SMTP_PASSWORD", generated_smtp_cred)

    generated_reset_val = secrets.token_urlsafe(16)
    send_password_reset_notification(
        recipient_email="estudante@ifpe.edu.br",
        reset_token=generated_reset_val,
        expires_minutes=30,
    )
    smtp_client.starttls.assert_called_once()
    smtp_client.login.assert_called_once_with("mailer@example.org", generated_smtp_cred)
    smtp_client.send_message.assert_called_once()

    smtp_client.reset_mock()
    monkeypatch.setattr(settings, "SMTP_USE_TLS", False)
    monkeypatch.setattr(settings, "SMTP_USERNAME", "")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", "")
    send_password_reset_notification(
        recipient_email="estudante@ifpe.edu.br",
        reset_token=generated_reset_val,
        expires_minutes=30,
    )
    smtp_client.starttls.assert_not_called()
    smtp_client.login.assert_not_called()
    smtp_client.send_message.assert_called_once()

    smtp_client.send_message.side_effect = smtplib.SMTPException("SMTP down")
    with caplog.at_level(logging.WARNING):
        send_password_reset_notification(
            recipient_email="estudante@ifpe.edu.br",
            reset_token=generated_reset_val,
            expires_minutes=30,
        )
    assert generated_reset_val not in caplog.text

    monkeypatch.setattr(settings, "SMTP_HOST", "")
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    caplog.clear()
    prod_val = secrets.token_urlsafe(16)
    with caplog.at_level(logging.INFO):
        send_password_reset_notification(
            recipient_email="estudante@ifpe.edu.br",
            reset_token=prod_val,
            expires_minutes=30,
        )
    assert prod_val not in caplog.text

    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    dev_val = secrets.token_urlsafe(16)
    with caplog.at_level(logging.DEBUG):
        send_password_reset_notification(
            recipient_email=None,
            reset_token=dev_val,
            expires_minutes=30,
        )
    assert dev_val not in caplog.text


def test_consume_password_reset_token_handles_naive_expired_datetime(
    db_session: Session, monkeypatch
):
    operator = _create_operator(
        db_session,
        name="Operador Naive",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    naive_record = PasswordResetToken(
        token_hash=hash_reset_token("naive-expired-value"),
        account_type=ACCOUNT_TYPE_OPERATOR,
        user_id=operator.id,
        expires_at=datetime.datetime(2020, 1, 1, 0, 0, 0),
    )

    class _FakeQuery:
        def filter(self, *args, **kwargs):
            return self

        def with_for_update(self):
            return self

        def first(self):
            return naive_record

    monkeypatch.setattr(db_session, "query", lambda *args, **kwargs: _FakeQuery())
    with pytest.raises(Exception) as exc_info:
        consume_password_reset_token(db_session, "naive-expired-value")
    assert exc_info.value.status_code == status.HTTP_400_BAD_REQUEST


def test_change_password_invalidates_pending_password_reset_tokens(
    client: TestClient, db_session: Session, monkeypatch
):
    captured_tokens: list[str] = []

    def fake_dispatch(*, recipient_email, reset_token, expires_minutes):
        captured_tokens.append(reset_token)

    monkeypatch.setattr(
        "app.api.routers.auth.send_password_reset_notification",
        fake_dispatch,
    )

    person = _create_person(
        db_session,
        name="Aluno Invalida Token",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    forgot_resp = client.post(
        "/api/v1/auth/forgot-password",
        json={"identifier": person.matricula},
    )
    assert forgot_resp.status_code == status.HTTP_200_OK
    assert len(captured_tokens) == 1
    pending_raw_token = captured_tokens[0]

    bearer = _login_bearer(client, "/api/v1/auth/pessoa/login", person.matricula)
    change_resp = client.post(
        "/api/v1/auth/change-password",
        headers={"Authorization": f"Bearer {bearer}"},
        json={
            "current_password": SAMPLE_INITIAL_CREDENTIAL,
            "new_password": SAMPLE_NEW_CREDENTIAL,
        },
    )
    assert change_resp.status_code == status.HTTP_200_OK

    reset_resp = client.post(
        "/api/v1/auth/reset-password",
        json={
            "token": pending_raw_token,
            "new_password": "Third#Password3",
        },
    )
    assert reset_resp.status_code == status.HTTP_400_BAD_REQUEST


def test_create_password_reset_token_prunes_expired_tokens(db_session: Session):
    person = _create_person(
        db_session,
        name="Aluno Prune Expirado",
        password_hash=get_password_hash(SAMPLE_INITIAL_CREDENTIAL),
    )
    expired_hash = hash_reset_token(secrets.token_urlsafe(16))
    expired_row = PasswordResetToken(
        token_hash=expired_hash,
        account_type=ACCOUNT_TYPE_PERSON,
        user_id=person.id,
        expires_at=datetime.datetime.now(datetime.timezone.utc)
        - datetime.timedelta(minutes=5),
    )
    db_session.add(expired_row)
    db_session.commit()

    create_password_reset_token(
        db_session,
        account_type=ACCOUNT_TYPE_PERSON,
        user_id=person.id,
    )

    remaining_expired = (
        db_session.query(PasswordResetToken)
        .filter(PasswordResetToken.token_hash == expired_hash)
        .first()
    )
    assert remaining_expired is None


def test_send_password_reset_notification_handles_invalid_recipient_header_safely(
    monkeypatch, caplog
):
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.test")
    generated_token = secrets.token_urlsafe(16)

    with caplog.at_level(logging.WARNING):
        send_password_reset_notification(
            recipient_email="invalid\nheader@ifpe.edu.br",
            reset_token=generated_token,
            expires_minutes=30,
        )

    assert "Failed to dispatch password reset email via configured SMTP." in caplog.text
    assert generated_token not in caplog.text
