from unittest.mock import MagicMock

from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.dependencies.security import get_current_actor
from app.api.routers import auth as auth_router
from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.security import DUMMY_PASSWORD_HASH, verify_password
from app.models.enums import PerfilOperador, TipoVinculo
from app.models.pessoa import Pessoa
from app.models.usuario import UsuarioSistema


def test_login_manual_returns_429_when_rate_limit_exceeded(
    client: TestClient, monkeypatch
):
    monkeypatch.setattr(settings, "RATE_LIMIT_AUTH", "5/minute")
    limiter.enabled = True
    limiter.reset()

    for _ in range(5):
        response = client.post(
            "/api/v1/auth/login",
            json={"login": "missing_user", "senha": "wrong-password"},
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED

    blocked_response = client.post(
        "/api/v1/auth/login",
        json={"login": "missing_user", "senha": "wrong-password"},
    )
    assert blocked_response.status_code == status.HTTP_429_TOO_MANY_REQUESTS
    assert "Muitas requisições" in blocked_response.json()["detail"]


def test_get_person_by_matricula_returns_429_when_rate_limit_exceeded(
    client: TestClient, db_session: Session, monkeypatch
):
    person = (
        db_session.query(Pessoa).filter(Pessoa.matricula == "20261RATE0001").first()
    )
    if not person:
        person = Pessoa(
            matricula="20261RATE0001",
            nome="Rate Limited Student",
            cpf="70000030066",
            tipo_vinculo=TipoVinculo.ALUNO,
            email="rate_limit@discente.ifpe.edu.br",
        )
        db_session.add(person)
        db_session.commit()

    def override_admin_actor():
        return UsuarioSistema(
            id=99,
            nome="Rate Admin",
            login="rate_admin@ifpe.edu.br",
            perfil=PerfilOperador.ADMIN,
            status=True,
        )

    monkeypatch.setattr(settings, "RATE_LIMIT_PERSON_READ", "2/minute")
    limiter.enabled = True
    limiter.reset()

    client.app.dependency_overrides[get_current_actor] = override_admin_actor
    try:
        for _ in range(2):
            ok_response = client.get("/api/v1/pessoas/20261RATE0001")
            assert ok_response.status_code == status.HTTP_200_OK

        blocked_response = client.get("/api/v1/pessoas/20261RATE0001")
        assert blocked_response.status_code == status.HTTP_429_TOO_MANY_REQUESTS
        assert "Muitas requisições" in blocked_response.json()["detail"]
    finally:
        client.app.dependency_overrides.pop(get_current_actor, None)


def test_login_manual_executes_dummy_password_verification_when_user_not_found(
    client: TestClient, monkeypatch
):
    verify_spy = MagicMock(wraps=verify_password)
    monkeypatch.setattr(auth_router, "verify_password", verify_spy)

    response = client.post(
        "/api/v1/auth/login",
        json={"login": "nonexistent_account", "senha": "wrong-password"},
    )

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"] == "Credenciais inválidas"
    verify_spy.assert_called_once_with("", DUMMY_PASSWORD_HASH)


def test_login_person_executes_dummy_password_verification_when_senha_hash_is_missing(
    client: TestClient, db_session: Session, monkeypatch
):
    person = (
        db_session.query(Pessoa).filter(Pessoa.matricula == "20261RATE0002").first()
    )
    if not person:
        person = Pessoa(
            matricula="20261RATE0002",
            nome="No Password Hash",
            cpf="70000030147",
            tipo_vinculo=TipoVinculo.ALUNO,
            senha_hash=None,
        )
        db_session.add(person)
        db_session.commit()

    verify_spy = MagicMock(wraps=verify_password)
    monkeypatch.setattr(auth_router, "verify_password", verify_spy)

    response = client.post(
        "/api/v1/auth/pessoa/login",
        json={"login": "20261RATE0002", "senha": "any-password"},
    )

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"] == "Credenciais inválidas"
    verify_spy.assert_called_once_with("", DUMMY_PASSWORD_HASH)


def test_verify_stored_password_executes_dummy_verification_on_unknown_hash_error(
    monkeypatch,
):
    verify_spy = MagicMock(wraps=verify_password)
    monkeypatch.setattr(auth_router, "verify_password", verify_spy)

    result = auth_router._verify_stored_password("secret", "not-a-valid-bcrypt-hash")

    assert result is False
    assert verify_spy.call_count == 2
    assert verify_spy.call_args_list[0].args == ("secret", "not-a-valid-bcrypt-hash")
    assert verify_spy.call_args_list[1].args == ("", DUMMY_PASSWORD_HASH)


def test_login_manual_returns_401_and_equalizes_timing_for_overlong_password(
    client: TestClient, monkeypatch
):
    verify_spy = MagicMock(wraps=verify_password)
    monkeypatch.setattr(auth_router, "verify_password", verify_spy)

    response = client.post(
        "/api/v1/auth/login",
        json={"login": "missing_user", "senha": "a" * 80},
    )

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"] == "Credenciais inválidas"
    verify_spy.assert_called_once_with("", DUMMY_PASSWORD_HASH)
