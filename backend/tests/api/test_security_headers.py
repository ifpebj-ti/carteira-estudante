from fastapi import Request, status
from fastapi.testclient import TestClient
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.core.config import settings
from app.main import create_app


def _parse_set_cookie(set_cookie_header: str) -> tuple[str, set[str]]:
    parts = [
        part.strip().lower() for part in set_cookie_header.split(";") if part.strip()
    ]
    if not parts:
        return "", set()
    return parts[0], set(parts[1:])


def _parse_set_cookie(set_cookie_header: str) -> tuple[str, set[str]]:
    parts = [
        part.strip().lower() for part in set_cookie_header.split(";") if part.strip()
    ]
    if not parts:
        return "", set()
    return parts[0], set(parts[1:])


def test_root_returns_security_headers_on_http_response(client: TestClient):
    response = client.get("/")
    assert response.status_code == status.HTTP_200_OK

    assert "X-Content-Type-Options" in response.headers
    assert response.headers["X-Content-Type-Options"] == "nosniff"

    assert "Cross-Origin-Resource-Policy" in response.headers
    assert response.headers["Cross-Origin-Resource-Policy"] == "same-origin"

    assert "Cache-Control" in response.headers
    assert response.headers["Cache-Control"] == "no-store, no-cache, must-revalidate"


def test_static_photo_returns_cross_origin_resource_policy_header(
    client: TestClient, monkeypatch, tmp_path
):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir(parents=True, exist_ok=True)
    sample_file = photos_dir / "security_header_probe.jpg"
    sample_file.write_bytes(b"fake-image-bytes")

    static_mount = next(
        route.app
        for route in client.app.routes
        if getattr(route, "path", None) == "/static"
    )
    monkeypatch.setattr(static_mount, "all_directories", [str(tmp_path)])

    response = client.get("/static/photos/security_header_probe.jpg")

    assert response.status_code == status.HTTP_200_OK
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Cross-Origin-Resource-Policy"] == "cross-origin"
    assert "public" in response.headers["Cache-Control"]


def test_trusted_proxy_hosts_list_parses_comma_separated_hosts_and_cidrs(monkeypatch):
    monkeypatch.setattr(
        settings, "TRUSTED_PROXY_HOSTS", " 127.0.0.1 , 172.18.0.0/16 , "
    )

    assert settings.trusted_proxy_hosts_list == ["127.0.0.1", "172.18.0.0/16"]

    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOSTS", " , ")

    assert settings.trusted_proxy_hosts_list == []


def test_add_security_headers_sets_hsts_when_environment_is_production(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")

    with TestClient(create_app(), base_url="http://testserver") as test_client:
        response = test_client.get("/")

    assert response.status_code == status.HTTP_200_OK
    assert (
        response.headers["Strict-Transport-Security"]
        == "max-age=31536000; includeSubDomains"
    )


def test_add_security_headers_sets_hsts_when_request_scheme_is_https(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")

    with TestClient(create_app(), base_url="https://testserver") as test_client:
        response = test_client.get("/")

    assert response.status_code == status.HTTP_200_OK
    assert (
        response.headers["Strict-Transport-Security"]
        == "max-age=31536000; includeSubDomains"
    )


def test_add_security_headers_omits_hsts_on_http_in_development(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")

    with TestClient(create_app(), base_url="http://testserver") as test_client:
        response = test_client.get("/")

    assert response.status_code == status.HTTP_200_OK
    assert "Strict-Transport-Security" not in response.headers


def test_proxy_headers_middleware_applies_forwarded_proto_from_trusted_host(
    monkeypatch,
):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOSTS", "127.0.0.1,172.18.0.0/16")

    test_app = create_app()
    assert test_app.user_middleware[0].cls is ProxyHeadersMiddleware

    @test_app.get("/_probe-scheme")
    def probe_scheme(request: Request):
        return {"scheme": request.url.scheme}

    for trusted_ip in ("127.0.0.1", "172.18.0.10"):
        with TestClient(
            test_app,
            base_url="http://testserver",
            client=(trusted_ip, 50000),
        ) as test_client:
            response = test_client.get(
                "/_probe-scheme", headers={"X-Forwarded-Proto": "https"}
            )

        assert response.status_code == status.HTTP_200_OK
        assert response.json() == {"scheme": "https"}
        assert (
            response.headers["Strict-Transport-Security"]
            == "max-age=31536000; includeSubDomains"
        )


def test_proxy_headers_middleware_ignores_forwarded_proto_from_untrusted_host(
    monkeypatch,
):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOSTS", "127.0.0.1")

    test_app = create_app()

    @test_app.get("/_probe-scheme")
    def probe_scheme(request: Request):
        return {"scheme": request.url.scheme}

    with TestClient(
        test_app,
        base_url="http://testserver",
        client=("203.0.113.10", 50000),
    ) as test_client:
        response = test_client.get(
            "/_probe-scheme", headers={"X-Forwarded-Proto": "https"}
        )

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"scheme": "http"}
    assert "Strict-Transport-Security" not in response.headers


def test_session_middleware_sets_secure_and_samesite_lax_in_production(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")

    test_app = create_app()

    @test_app.get("/_probe-session")
    def probe_session(request: Request):
        request.session["probe"] = "ok"
        return {"ok": True}

    with TestClient(test_app, base_url="https://testserver") as test_client:
        response = test_client.get("/_probe-session")

    assert response.status_code == status.HTTP_200_OK
    cookie_pair, cookie_attributes = _parse_set_cookie(
        response.headers.get("set-cookie", "")
    )
    assert cookie_pair.startswith("session=")
    assert "httponly" in cookie_attributes
    assert "samesite=lax" in cookie_attributes
    assert "secure" in cookie_attributes


def test_session_middleware_omits_secure_and_keeps_samesite_lax_in_development(
    monkeypatch,
):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")

    test_app = create_app()

    @test_app.get("/_probe-session")
    def probe_session(request: Request):
        request.session["probe"] = "ok"
        return {"ok": True}

    with TestClient(test_app, base_url="http://testserver") as test_client:
        response = test_client.get("/_probe-session")

    assert response.status_code == status.HTTP_200_OK
    cookie_pair, cookie_attributes = _parse_set_cookie(
        response.headers.get("set-cookie", "")
    )
    assert cookie_pair.startswith("session=")
    assert "httponly" in cookie_attributes
    assert "samesite=lax" in cookie_attributes
    assert "secure" not in cookie_attributes
