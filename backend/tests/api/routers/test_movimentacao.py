from datetime import datetime, timedelta, timezone

from fastapi import status
from fastapi.testclient import TestClient

from app.api.dependencies import get_current_user
from app.api.routers.auth import create_access_token
from app.models.enums import PerfilOperador, SentidoMovimentacao
from app.models.movimentacao import Movimentacao
from app.models.pessoa import Pessoa
from app.models.used_qr_token import UsedQrToken
from app.models.usuario import UsuarioSistema
from app.services.qr_crypto_service import (
    generate_printed_qr_token,
    generate_qr_token,
)


def override_get_current_user():
    return UsuarioSistema(
        id=1,
        nome="Test Operator",
        login="op@test.com",
        senha_hash="hashed_test_secret",  # noqa: S106
        perfil=PerfilOperador.PORTEIRO,
        status=True,
    )


def override_get_admin_user():
    return UsuarioSistema(
        id=2,
        nome="Admin Operator",
        login="admin_qr@test.com",
        senha_hash="hashed_test_secret",  # noqa: S106
        perfil=PerfilOperador.ADMIN,
        status=True,
    )


def _ensure_scan_fixtures(db_session):
    person = db_session.query(Pessoa).filter(Pessoa.id == 1).first()
    if not person:
        person = Pessoa(
            id=1,
            matricula="20241EWBJ0002",
            nome="Test Student",
            cpf="12345670088",
            tipo_vinculo="ALUNO",
            qr_code_hash="qr",
        )
        db_session.add(person)

    operator = db_session.query(UsuarioSistema).filter(UsuarioSistema.id == 1).first()
    if not operator:
        operator = UsuarioSistema(
            id=1,
            nome="Test Operator",
            login="op@test.com",
            senha_hash="hashed_test_secret",  # noqa: S106
            perfil=PerfilOperador.PORTEIRO,
        )
        db_session.add(operator)

    db_session.commit()


def test_scan_qr_code_returns_200_and_records_movement_for_active_person(
    client: TestClient, db_session
):
    _ensure_scan_fixtures(db_session)
    token = generate_qr_token(person_id=1)

    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        response = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.clear()

    assert response.status_code == 200
    data = response.json()
    assert data["status"] is True
    assert "student_name" in data
    assert data["student_tipo_vinculo"] == "ALUNO"
    assert data["movement_type"] in [
        SentidoMovimentacao.ENTRADA.value,
        SentidoMovimentacao.SAIDA.value,
    ]


def test_scan_qr_code_returns_401_when_token_is_invalid(client: TestClient):
    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        response = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": "invalid-token", "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.clear()

    assert response.status_code == 401
    assert response.json()["detail"] == "Forged or invalid QR Code."


def test_scan_qr_code_returns_404_when_person_is_not_found(client: TestClient):
    token = generate_qr_token(person_id=9999)

    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        response = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.clear()

    assert response.status_code == 404
    assert response.json()["detail"] == "Pessoa não encontrado."


def test_scan_qr_code_returns_200_with_status_false_when_person_is_inactive(
    client: TestClient, db_session
):
    person = Pessoa(
        matricula="20241EWBJ0098",
        nome="Inactive Student",
        cpf="12345670098",
        tipo_vinculo="ALUNO",
        qr_code_hash="qr-inactive",
        status=False,
    )
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)

    token = generate_qr_token(person_id=person.id)
    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        response = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.clear()

    assert response.status_code == 200
    data = response.json()
    assert data["status"] is False
    assert data["student_name"] == "Inactive Student"
    assert data["student_tipo_vinculo"] == "ALUNO"
    assert data["movement_type"] == SentidoMovimentacao.ENTRADA.value


def test_list_movement_history_returns_401_when_unauthenticated(
    client: TestClient,
):
    client.cookies.clear()
    response = client.get("/api/v1/movimentacao/historico")
    assert response.status_code == 401


def test_list_movement_history_returns_200_and_omits_pii_for_operator(
    client: TestClient, db_session
):
    person = Pessoa(
        matricula="20241EWBJ0097",
        nome="History Student",
        cpf="12345670097",
        tipo_vinculo="ALUNO",
        qr_code_hash="qr-hist",
        status=True,
    )
    operator = db_session.query(UsuarioSistema).filter(UsuarioSistema.id == 1).first()
    if not operator:
        operator = UsuarioSistema(
            id=1,
            nome="Test Operator",
            login="op@test.com",
            senha_hash="hashed_test_secret",  # noqa: S106
            perfil=PerfilOperador.PORTEIRO,
            status=True,
        )
        db_session.add(operator)
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)

    token = generate_qr_token(person_id=person.id)
    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        scan_resp = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": token, "local_acesso": "PORTARIA"},
        )
        assert scan_resp.status_code == 200

        hist_resp = client.get("/api/v1/movimentacao/historico?limit=10")
    finally:
        client.app.dependency_overrides.clear()

    assert hist_resp.status_code == 200
    items = hist_resp.json()
    assert len(items) >= 1
    latest = items[0]
    assert latest["pessoa_id"] == person.id
    assert latest["pessoa_nome"] == "History Student"
    assert latest["pessoa_tipo_vinculo"] == "ALUNO"
    assert latest["tipo"] == SentidoMovimentacao.ENTRADA.value
    assert latest["local_acesso"] == "PORTARIA"
    assert "pessoa_matricula" not in latest
    assert "operador_nome" not in latest
    assert "operador_id" not in latest


def test_list_movement_history_returns_403_when_called_with_person_token(
    client: TestClient,
):
    person_token = create_access_token(
        {
            "sub": "1",
            "matricula": "20241EWBJ0002",
            "role": "ALUNO",
            "account_type": "pessoa",
        }
    )
    resp = client.get(
        "/api/v1/movimentacao/historico",
        headers={"Authorization": f"Bearer {person_token}"},
    )
    assert resp.status_code == 403


def test_scan_qr_code_returns_404_when_person_is_soft_deleted(
    client: TestClient, db_session
):
    person = Pessoa(
        matricula="20241EWBJ0096",
        nome="Deleted Student",
        cpf="12345670096",
        tipo_vinculo="ALUNO",
        qr_code_hash="qr-deleted",
        status=True,
        deleted_at=datetime.now(timezone.utc),
    )
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)

    token = generate_qr_token(person_id=person.id)
    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        response = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.clear()

    assert response.status_code == 404
    assert response.json()["detail"] == "Pessoa não encontrado."


def test_scan_qr_code_consumes_dynamic_token_once_and_rejects_replay_with_409(
    client: TestClient, db_session
):
    _ensure_scan_fixtures(db_session)
    expired_token = UsedQrToken(
        jti="expired-jti-cleanup-test",
        pessoa_id=1,
        expires_at=datetime.now(timezone.utc) - timedelta(minutes=5),
    )
    db_session.add(expired_token)
    db_session.commit()

    before_count = (
        db_session.query(Movimentacao).filter(Movimentacao.pessoa_id == 1).count()
    )
    dynamic_token = generate_qr_token(person_id=1)

    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        first_scan = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": dynamic_token, "local_acesso": "PORTARIA"},
        )
        replay_scan = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": dynamic_token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.pop(get_current_user, None)

    assert first_scan.status_code == status.HTTP_200_OK
    assert first_scan.json()["status"] is True
    assert replay_scan.status_code == status.HTTP_409_CONFLICT
    assert "utilizado" in replay_scan.json()["detail"]

    after_count = (
        db_session.query(Movimentacao).filter(Movimentacao.pessoa_id == 1).count()
    )
    assert after_count == before_count + 1
    assert (
        db_session.query(UsedQrToken)
        .filter(UsedQrToken.jti == "expired-jti-cleanup-test")
        .first()
        is None
    )


def test_scan_qr_code_allows_multiple_scans_for_valid_printed_token(
    client: TestClient, db_session
):
    _ensure_scan_fixtures(db_session)
    person = Pessoa(
        matricula="20261EWBJ8801",
        nome="Printed Card Student",
        cpf="88000000105",
        tipo_vinculo="ALUNO",
        status=True,
        status_matricula="Ativo",
        card_version=1,
    )
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)

    printed_token = generate_printed_qr_token(
        person_id=person.id, card_version=person.card_version
    )

    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        scan_1 = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": printed_token, "local_acesso": "PORTARIA"},
        )
        scan_2 = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": printed_token, "local_acesso": "PORTARIA"},
        )
        scan_3 = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": printed_token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.pop(get_current_user, None)

    assert scan_1.status_code == status.HTTP_200_OK
    assert scan_2.status_code == status.HTTP_200_OK
    assert scan_3.status_code == status.HTTP_200_OK
    assert scan_1.json()["movement_type"] == SentidoMovimentacao.ENTRADA.value
    assert scan_2.json()["movement_type"] == SentidoMovimentacao.SAIDA.value
    assert scan_3.json()["movement_type"] == SentidoMovimentacao.ENTRADA.value


def test_scan_qr_code_rejects_printed_token_after_card_reissue_and_accepts_new_version(
    client: TestClient, db_session
):
    _ensure_scan_fixtures(db_session)
    person = Pessoa(
        matricula="20261EWBJ8802",
        nome="Reissue Card Student",
        cpf="88000000296",
        tipo_vinculo="ALUNO",
        status=True,
        status_matricula="Ativo",
        card_version=1,
    )
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)

    old_printed_token = generate_printed_qr_token(person_id=person.id, card_version=1)

    client.app.dependency_overrides[get_current_user] = override_get_admin_user
    try:
        reissue_resp = client.post(f"/api/v1/pessoas/{person.matricula}/reissue-card")
    finally:
        client.app.dependency_overrides.pop(get_current_user, None)

    assert reissue_resp.status_code == status.HTTP_200_OK
    reissue_data = reissue_resp.json()
    assert reissue_data["card_version"] == 2
    assert reissue_data["qr_type"] == "printed"
    new_printed_token = reissue_data["qr_token"]

    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        revoked_scan = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": old_printed_token, "local_acesso": "PORTARIA"},
        )
        valid_scan = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": new_printed_token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.pop(get_current_user, None)

    assert revoked_scan.status_code == status.HTTP_401_UNAUTHORIZED
    assert "revogada" in revoked_scan.json()["detail"]
    assert valid_scan.status_code == status.HTTP_200_OK
    assert valid_scan.json()["status"] is True


def test_scan_qr_code_denies_printed_token_when_enrollment_status_becomes_irregular(
    client: TestClient, db_session
):
    _ensure_scan_fixtures(db_session)
    person = Pessoa(
        matricula="20261EWBJ8803",
        nome="Locked Enrollment Student",
        cpf="88000000377",
        tipo_vinculo="ALUNO",
        status=True,
        status_matricula="Trancado",
        card_version=1,
    )
    db_session.add(person)
    db_session.commit()
    db_session.refresh(person)

    printed_token = generate_printed_qr_token(person_id=person.id, card_version=1)
    client.app.dependency_overrides[get_current_user] = override_get_current_user
    try:
        locked_scan = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": printed_token, "local_acesso": "PORTARIA"},
        )
        person.status_matricula = "Inativo"
        db_session.commit()
        inactive_scan = client.post(
            "/api/v1/movimentacao/scan",
            json={"qr_code_hash": printed_token, "local_acesso": "PORTARIA"},
        )
    finally:
        client.app.dependency_overrides.pop(get_current_user, None)

    assert locked_scan.status_code == status.HTTP_200_OK
    assert locked_scan.json()["status"] is False
    assert inactive_scan.status_code == status.HTTP_200_OK
    assert inactive_scan.json()["status"] is False
    assert (
        db_session.query(Movimentacao)
        .filter(Movimentacao.pessoa_id == person.id)
        .count()
        == 0
    )
