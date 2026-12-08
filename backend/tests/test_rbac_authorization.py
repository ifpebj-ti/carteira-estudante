import datetime
import secrets
from typing import TypedDict

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.security import get_password_hash
from app.models.enums import (
    LocalAcesso,
    ModalidadeEnsino,
    PerfilOperador,
    TipoVinculo,
)
from app.models.movimentacao import Movimentacao
from app.models.pessoa import Pessoa
from app.models.usuario import UsuarioSistema
from app.services.qr_crypto_service import generate_qr_token

RBAC_FIXTURE_PASSWORD = secrets.token_urlsafe(16)


class RbacActors(TypedDict):
    admin: UsuarioSistema
    doorman: UsuarioSistema
    student_one: Pessoa
    student_two: Pessoa


def _sync_rbac_sequences(db_session: Session) -> None:
    db_session.execute(
        text(
            "SELECT setval("
            "pg_get_serial_sequence('usuarios_sistema', 'id'), "
            "COALESCE((SELECT MAX(id) FROM usuarios_sistema), 1), "
            "(SELECT EXISTS(SELECT 1 FROM usuarios_sistema))"
            ")"
        )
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
    db_session.execute(
        text(
            "SELECT setval("
            "pg_get_serial_sequence('movimentacoes', 'id'), "
            "COALESCE((SELECT MAX(id) FROM movimentacoes), 1), "
            "(SELECT EXISTS(SELECT 1 FROM movimentacoes))"
            ")"
        )
    )


def _login_and_get_headers(
    client: TestClient,
    login: str,
    password: str = RBAC_FIXTURE_PASSWORD,
) -> dict[str, str]:
    client.cookies.clear()
    response = client.post(
        "/api/v1/auth/login",
        json={"login": login, "senha": password},
    )
    assert response.status_code == status.HTTP_200_OK, response.text
    token = response.json()["access_token"]
    client.cookies.clear()
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def rbac_actors(db_session: Session):
    _sync_rbac_sequences(db_session)

    password_hash = get_password_hash(RBAC_FIXTURE_PASSWORD)

    admin_user = UsuarioSistema(
        nome="Admin RBAC Test",
        login="rbac_admin_test",
        senha_hash=password_hash,
        perfil=PerfilOperador.ADMIN,
        status=True,
    )
    doorman_user = UsuarioSistema(
        nome="Doorman RBAC Test",
        login="rbac_doorman_test",
        senha_hash=password_hash,
        perfil=PerfilOperador.PORTEIRO,
        status=True,
    )
    student_one = Pessoa(
        nome="Student One RBAC",
        matricula="20261EWBJ9001",
        cpf="12352247322",
        tipo_vinculo=TipoVinculo.ALUNO,
        modalidade=ModalidadeEnsino.SUPERIOR,
        curso="Engenharia de Software",
        data_nascimento=datetime.date(2003, 1, 15),
        status_matricula="Ativo",
        is_interno=False,
        email="rbac_student1@discente.ifpe.edu.br",
        senha_hash=password_hash,
        qr_code_hash="20261EWBJ9001-student-active",
        status=True,
    )
    student_two = Pessoa(
        nome="Student Two RBAC",
        matricula="20261EWBJ9002",
        cpf="12352254612",
        tipo_vinculo=TipoVinculo.ALUNO,
        modalidade=ModalidadeEnsino.SUPERIOR,
        curso="Engenharia de Software",
        data_nascimento=datetime.date(2003, 5, 20),
        status_matricula="Ativo",
        is_interno=False,
        email="rbac_student2@discente.ifpe.edu.br",
        senha_hash=password_hash,
        qr_code_hash="20261EWBJ9002-student-active",
        status=True,
    )

    db_session.add_all([admin_user, doorman_user, student_one, student_two])
    db_session.commit()
    for actor in (admin_user, doorman_user, student_one, student_two):
        db_session.refresh(actor)

    try:
        yield {
            "admin": admin_user,
            "doorman": doorman_user,
            "student_one": student_one,
            "student_two": student_two,
        }
    finally:
        db_session.rollback()
        db_session.query(Movimentacao).filter(
            Movimentacao.pessoa_id.in_([student_one.id, student_two.id])
        ).delete(synchronize_session=False)
        db_session.query(Pessoa).filter(
            Pessoa.id.in_([student_one.id, student_two.id])
        ).delete(synchronize_session=False)
        db_session.query(UsuarioSistema).filter(
            UsuarioSistema.id.in_([admin_user.id, doorman_user.id])
        ).delete(synchronize_session=False)
        db_session.commit()


def test_protected_routes_return_401_when_request_is_unauthenticated(
    client: TestClient,
    rbac_actors: RbacActors,
) -> None:
    client.cookies.clear()
    student_one = rbac_actors["student_one"]

    assert client.get("/api/v1/auth/me").status_code == status.HTTP_401_UNAUTHORIZED
    assert (
        client.get("/api/v1/auth/pessoa/me").status_code == status.HTTP_401_UNAUTHORIZED
    )
    assert (
        client.get("/api/v1/auth/usuarios").status_code == status.HTTP_401_UNAUTHORIZED
    )
    assert client.get("/api/v1/pessoas").status_code == status.HTTP_401_UNAUTHORIZED
    assert (
        client.get(f"/api/v1/pessoas/{student_one.matricula}").status_code
        == status.HTTP_401_UNAUTHORIZED
    )
    assert (
        client.get("/api/v1/pessoas/me/printed-qr").status_code
        == status.HTTP_401_UNAUTHORIZED
    )
    assert (
        client.get(f"/api/v1/pessoas/{student_one.matricula}/printed-qr").status_code
        == status.HTTP_401_UNAUTHORIZED
    )
    assert (
        client.post(f"/api/v1/pessoas/{student_one.matricula}/reissue-card").status_code
        == status.HTTP_401_UNAUTHORIZED
    )
    assert (
        client.get("/api/v1/movimentacao/historico").status_code
        == status.HTTP_401_UNAUTHORIZED
    )
    assert (
        client.post(
            "/api/v1/movimentacao/scan",
            json={
                "qr_code_hash": "unauthenticated-token",
                "local_acesso": LocalAcesso.PORTARIA.value,
            },
        ).status_code
        == status.HTTP_401_UNAUTHORIZED
    )


def test_student_actor_allows_self_profile_and_returns_403_on_restricted_routes(
    client: TestClient,
    rbac_actors: RbacActors,
) -> None:
    student_one = rbac_actors["student_one"]
    student_two = rbac_actors["student_two"]
    headers = _login_and_get_headers(client, student_one.matricula)

    me_response = client.get("/api/v1/auth/pessoa/me", headers=headers)
    assert me_response.status_code == status.HTTP_200_OK
    assert me_response.json()["matricula"] == student_one.matricula
    assert "qr_token" in me_response.json()

    own_detail_response = client.get(
        f"/api/v1/pessoas/{student_one.matricula}",
        headers=headers,
    )
    assert own_detail_response.status_code == status.HTTP_200_OK

    own_printed_qr_response = client.get(
        "/api/v1/pessoas/me/printed-qr",
        headers=headers,
    )
    assert own_printed_qr_response.status_code == status.HTTP_200_OK
    assert own_printed_qr_response.json()["matricula"] == student_one.matricula
    assert own_printed_qr_response.json()["qr_type"] == "printed"
    assert own_printed_qr_response.json()["qr_token"]

    assert (
        client.get(
            f"/api/v1/pessoas/{student_two.matricula}/printed-qr",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.post(
            f"/api/v1/pessoas/{student_two.matricula}/reissue-card",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.post(
            f"/api/v1/pessoas/{student_one.matricula}/reissue-card",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )

    assert (
        client.get("/api/v1/auth/me", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get(
            f"/api/v1/pessoas/{student_two.matricula}",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.post(
            f"/api/v1/pessoas/{student_two.id}/photo",
            files={"file": ("avatar.jpg", b"test", "image/jpeg")},
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/pessoas", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.patch(
            f"/api/v1/pessoas/{student_one.matricula}",
            json={"nome": "Unauthorized Attempt"},
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/auth/usuarios", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get(
            f"/api/v1/pessoas/{student_one.matricula}/printed-qr",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/movimentacao/historico", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.post(
            "/api/v1/movimentacao/scan",
            json={
                "qr_code_hash": generate_qr_token(student_one.id),
                "local_acesso": LocalAcesso.PORTARIA.value,
            },
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )


def test_doorman_actor_allows_gate_routes_and_returns_403_on_admin_routes(
    client: TestClient,
    rbac_actors: RbacActors,
) -> None:
    doorman = rbac_actors["doorman"]
    student_one = rbac_actors["student_one"]
    headers = _login_and_get_headers(client, doorman.login)

    me_response = client.get("/api/v1/auth/me", headers=headers)
    assert me_response.status_code == status.HTTP_200_OK
    assert me_response.json()["perfil"] == PerfilOperador.PORTEIRO.value

    assert (
        client.get("/api/v1/movimentacao/historico", headers=headers).status_code
        == status.HTTP_200_OK
    )

    qr_token = generate_qr_token(student_one.id)
    scan_response = client.post(
        "/api/v1/movimentacao/scan",
        json={
            "qr_code_hash": qr_token,
            "local_acesso": LocalAcesso.PORTARIA.value,
        },
        headers=headers,
    )
    assert scan_response.status_code == status.HTTP_200_OK
    assert scan_response.json()["status"] is True

    assert (
        client.get("/api/v1/auth/pessoa/me", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/pessoas", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get(
            f"/api/v1/pessoas/{student_one.matricula}",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.patch(
            f"/api/v1/pessoas/{student_one.matricula}",
            json={"nome": "Doorman Unauthorized Edit"},
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.post(
            f"/api/v1/pessoas/{student_one.id}/photo",
            files={"file": ("avatar.jpg", b"test", "image/jpeg")},
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/auth/usuarios", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/pessoas/me/printed-qr", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get(
            f"/api/v1/pessoas/{student_one.matricula}/printed-qr",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.post(
            f"/api/v1/pessoas/{student_one.matricula}/reissue-card",
            headers=headers,
        ).status_code
        == status.HTTP_403_FORBIDDEN
    )


def test_admin_actor_allows_full_administrative_and_operational_routes(
    client: TestClient,
    rbac_actors: RbacActors,
) -> None:
    admin = rbac_actors["admin"]
    student_one = rbac_actors["student_one"]
    headers = _login_and_get_headers(client, admin.login)

    me_response = client.get("/api/v1/auth/me", headers=headers)
    assert me_response.status_code == status.HTTP_200_OK
    assert me_response.json()["perfil"] == PerfilOperador.ADMIN.value

    assert (
        client.get("/api/v1/auth/pessoa/me", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        client.get("/api/v1/auth/usuarios", headers=headers).status_code
        == status.HTTP_200_OK
    )
    assert (
        client.get(
            "/api/v1/pessoas",
            params={"skip": 10000, "limit": 1},
            headers=headers,
        ).status_code
        == status.HTTP_200_OK
    )
    detail_response = client.get(
        f"/api/v1/pessoas/{student_one.matricula}",
        headers=headers,
    )
    assert detail_response.status_code == status.HTTP_200_OK
    assert detail_response.json()["matricula"] == student_one.matricula

    assert (
        client.patch(
            f"/api/v1/pessoas/{student_one.matricula}",
            json={"nome": "Student One Updated"},
            headers=headers,
        ).status_code
        == status.HTTP_200_OK
    )
    assert (
        client.get("/api/v1/movimentacao/historico", headers=headers).status_code
        == status.HTTP_200_OK
    )
    assert (
        client.get("/api/v1/pessoas/me/printed-qr", headers=headers).status_code
        == status.HTTP_403_FORBIDDEN
    )
    printed_qr_resp = client.get(
        f"/api/v1/pessoas/{student_one.matricula}/printed-qr",
        headers=headers,
    )
    assert printed_qr_resp.status_code == status.HTTP_200_OK
    assert printed_qr_resp.json()["qr_type"] == "printed"
    initial_version = printed_qr_resp.json()["card_version"]

    reissue_resp = client.post(
        f"/api/v1/pessoas/{student_one.matricula}/reissue-card",
        headers=headers,
    )
    assert reissue_resp.status_code == status.HTTP_200_OK
    assert reissue_resp.json()["card_version"] == initial_version + 1
