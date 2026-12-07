from unittest.mock import MagicMock

from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.database import get_db
from app.main import app, create_app

client = TestClient(app)


def test_root_returns_200_and_api_metadata():

    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "online"
    assert "API - Carteira Estudantil IFPE" in data["message"]
    assert data["health"] == "/health"
    assert data["docs"] == "/docs"


def test_health_check_returns_200_when_database_is_connected():

    mock_db = MagicMock()
    mock_db.execute.return_value = None

    app.dependency_overrides[get_db] = lambda: mock_db

    response = client.get("/health")
    app.dependency_overrides.clear()

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_health_check_returns_500_when_database_connection_fails():
    mock_db = MagicMock()
    mock_db.execute.side_effect = Exception("Conexão recusada pelo PostgreSQL")

    app.dependency_overrides[get_db] = lambda: mock_db

    response = client.get("/health")
    app.dependency_overrides.clear()

    assert response.status_code == 500
    assert response.json() == {"detail": {"status": "error"}}
    assert "PostgreSQL" not in response.text


def test_create_app_disables_docs_endpoints_when_environment_is_production(
    monkeypatch,
):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")

    with TestClient(create_app()) as prod_client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            response = prod_client.get(path)
            assert response.status_code == 404


def test_create_app_enables_docs_endpoints_when_environment_is_development(
    monkeypatch,
):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")

    with TestClient(create_app()) as dev_client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            response = dev_client.get(path)
            assert response.status_code == 200
