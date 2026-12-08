import io
import json
import logging

import pytest
from fastapi.testclient import TestClient
from opentelemetry.sdk.trace import TracerProvider

from app.core.config import settings
from app.core.observability import (
    HTTP_LOGGER_NAME,
    REQUEST_ID_HEADER,
    JsonLogFormatter,
    configure_logging,
)
from app.main import app, create_app


def _attach_stream_to_http_logger() -> io.StringIO:
    """Redirect the configured HTTP logger StreamHandler to an in-memory buffer."""
    stream = io.StringIO()
    http_logger = logging.getLogger(HTTP_LOGGER_NAME)
    for handler in http_logger.handlers:
        if isinstance(handler, logging.StreamHandler):
            handler.setStream(stream)
    return stream


def test_metrics_endpoint_returns_200_and_prometheus_format_when_requested():
    with TestClient(app) as client:
        client.get("/")
        response = client.get("/metrics")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert "# HELP" in response.text
    assert "# TYPE" in response.text
    assert "http_requests_total" in response.text
    assert "http_request_duration_seconds" in response.text


def test_metrics_endpoint_groups_parameterized_routes_without_pii_labels():
    sample_matricula = "20261EWBJ0001"
    with TestClient(create_app()) as local_client:
        local_client.get(f"/api/v1/pessoas/{sample_matricula}")
        response = local_client.get("/metrics")

    assert response.status_code == 200
    assert "/api/v1/pessoas/{matricula}" in response.text
    assert sample_matricula not in response.text


def test_request_logging_middleware_emits_structured_json_with_status_and_duration():
    observed_app = create_app()
    stream = _attach_stream_to_http_logger()
    auth_header_value = "Bearer redacted-jwt-marker"
    cookie_header_value = "session_marker=redacted-cookie-marker"

    with TestClient(observed_app) as local_client:
        response = local_client.get(
            "/?sensitive_query=hidden-value",
            headers={
                "Authorization": auth_header_value,
                "Cookie": cookie_header_value,
            },
        )
        assert response.status_code == 200

    raw_output = stream.getvalue().strip()
    lines = [line for line in raw_output.splitlines() if line.strip()]
    assert len(lines) >= 1

    log_entry = json.loads(lines[-1])
    assert log_entry["level"] == "INFO"
    assert log_entry["logger"] == HTTP_LOGGER_NAME
    assert log_entry["message"] == "http_request"
    assert log_entry["method"] == "GET"
    assert log_entry["path"] == "/"
    assert log_entry["status_code"] == 200
    assert isinstance(log_entry["duration_ms"], float)
    assert log_entry["duration_ms"] >= 0
    assert "timestamp" in log_entry
    assert log_entry["request_id"] == response.headers[REQUEST_ID_HEADER]
    assert auth_header_value not in raw_output
    assert cookie_header_value not in raw_output
    assert "hidden-value" not in raw_output


def test_request_logging_middleware_propagates_valid_request_id_header():
    observed_app = create_app()
    stream = _attach_stream_to_http_logger()
    expected_id = "req-abc_123.45"

    with TestClient(observed_app) as local_client:
        response = local_client.get("/", headers={REQUEST_ID_HEADER: expected_id})

    assert response.status_code == 200
    assert response.headers[REQUEST_ID_HEADER] == expected_id
    log_entry = json.loads(stream.getvalue().strip().splitlines()[-1])
    assert log_entry["request_id"] == expected_id


def test_request_logging_middleware_replaces_invalid_request_id_header():
    observed_app = create_app()
    stream = _attach_stream_to_http_logger()
    unsafe_id = "bad value with spaces"

    with TestClient(observed_app) as local_client:
        response = local_client.get("/", headers={REQUEST_ID_HEADER: unsafe_id})

    assert response.status_code == 200
    returned_id = response.headers[REQUEST_ID_HEADER]
    assert returned_id != unsafe_id
    assert len(returned_id) == 32
    log_entry = json.loads(stream.getvalue().strip().splitlines()[-1])
    assert log_entry["request_id"] == returned_id


def test_request_logging_middleware_logs_route_template_and_404_path():
    observed_app = create_app()
    stream = _attach_stream_to_http_logger()
    sample_matricula = "20261EWBJ0001"

    with TestClient(observed_app) as local_client:
        local_client.get(f"/api/v1/pessoas/{sample_matricula}")
        local_client.get(f"/static/photos/{sample_matricula}.jpg")
        local_client.get("/nonexistent-probe")

    lines = [
        json.loads(line) for line in stream.getvalue().strip().splitlines() if line
    ]
    assert lines[0]["path"] == "/api/v1/pessoas/{matricula}"
    assert sample_matricula not in json.dumps(lines[0])
    assert lines[1]["path"] == "/static/{path}"
    assert sample_matricula not in json.dumps(lines[1])
    assert lines[2]["path"] == "/nonexistent-probe"
    assert lines[2]["status_code"] == 404


def test_json_log_formatter_serializes_plain_record_without_http_fields():
    formatter = JsonLogFormatter()
    record = logging.LogRecord(
        name=HTTP_LOGGER_NAME,
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="plain_event",
        args=(),
        exc_info=None,
    )

    payload = json.loads(formatter.format(record))
    assert payload["level"] == "INFO"
    assert payload["logger"] == HTTP_LOGGER_NAME
    assert payload["message"] == "plain_event"
    assert "timestamp" in payload
    assert "request_id" not in payload
    assert "method" not in payload
    assert "path" not in payload
    assert "status_code" not in payload
    assert "duration_ms" not in payload


def test_configure_logging_uses_plain_text_formatter_when_log_format_is_text():
    http_logger = configure_logging("text")

    assert http_logger.propagate is False
    assert len(http_logger.handlers) == 1
    formatter = http_logger.handlers[0].formatter
    assert formatter is not None
    assert not isinstance(formatter, JsonLogFormatter)
    configure_logging("json")


def test_setup_tracing_remains_noop_when_otlp_endpoint_is_empty(monkeypatch):
    monkeypatch.setattr(settings, "OTEL_EXPORTER_OTLP_ENDPOINT", "")

    observed_app = create_app()
    assert observed_app.state.tracer_provider is None
    with TestClient(observed_app) as local_client:
        response = local_client.get("/")
        assert response.status_code == 200


@pytest.mark.parametrize(
    ("configured_endpoint", "expected_endpoint"),
    [
        ("http://127.0.0.1:4318", "http://127.0.0.1:4318/v1/traces"),
        ("http://127.0.0.1:4318/v1/traces/", "http://127.0.0.1:4318/v1/traces"),
    ],
)
def test_setup_tracing_configures_otlp_provider_when_endpoint_is_set(
    monkeypatch,
    configured_endpoint,
    expected_endpoint,
):
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

    captured_endpoints: list[str] = []
    original_init = OTLPSpanExporter.__init__

    def spy_init(self, endpoint=None, **kwargs):
        captured_endpoints.append(endpoint)
        return original_init(self, endpoint=endpoint, **kwargs)

    monkeypatch.setattr(OTLPSpanExporter, "__init__", spy_init)
    monkeypatch.setattr(settings, "OTEL_EXPORTER_OTLP_ENDPOINT", configured_endpoint)
    monkeypatch.setattr(settings, "OTEL_SERVICE_NAME", "carteira-test-service")

    observed_app = create_app()
    provider = observed_app.state.tracer_provider
    assert isinstance(provider, TracerProvider)
    assert provider.resource.attributes["service.name"] == "carteira-test-service"
    assert captured_endpoints == [expected_endpoint]

    with TestClient(observed_app) as local_client:
        response = local_client.get("/")
        assert response.status_code == 200

    assert observed_app.state.tracer_provider is None
    assert not getattr(observed_app, "_is_instrumented_by_opentelemetry", False)


def test_setup_tracing_degrades_to_noop_when_otlp_endpoint_scheme_is_invalid(
    monkeypatch,
):
    monkeypatch.setattr(
        settings,
        "OTEL_EXPORTER_OTLP_ENDPOINT",
        "ftp://invalid-endpoint",
    )

    observed_app = create_app()
    assert observed_app.state.tracer_provider is None
