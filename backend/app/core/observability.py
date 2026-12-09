import json
import logging
import re
import sys
import time
import uuid
from datetime import datetime, timezone
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from prometheus_client import CollectorRegistry
from prometheus_fastapi_instrumentator import Instrumentator
from prometheus_fastapi_instrumentator.routing import get_route_name

from app.core.config import settings

REQUEST_ID_HEADER = "X-Request-ID"
HTTP_LOGGER_NAME = "app.http"
_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_ALLOWED_OTLP_SCHEMES = {"http", "https"}
_STRUCTURED_LOG_FIELDS = (
    "request_id",
    "method",
    "path",
    "status_code",
    "duration_ms",
)

logger = logging.getLogger(__name__)


class JsonLogFormatter(logging.Formatter):
    """Format log records as single-line JSON without leaking sensitive data."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "timestamp": datetime.fromtimestamp(
                record.created, tz=timezone.utc
            ).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for field in _STRUCTURED_LOG_FIELDS:
            value = getattr(record, field, None)
            if value is not None:
                payload[field] = value
        return json.dumps(payload, ensure_ascii=False)


def configure_logging(log_format: str | None = None) -> logging.Logger:
    """Configure the HTTP access logger according to the selected log format."""
    selected_format = (log_format or settings.LOG_FORMAT).strip().lower()
    http_logger = logging.getLogger(HTTP_LOGGER_NAME)
    http_logger.setLevel(logging.INFO)
    http_logger.handlers.clear()

    handler = logging.StreamHandler(sys.stdout)
    if selected_format == "json":
        handler.setFormatter(JsonLogFormatter())
    else:
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
        )

    http_logger.addHandler(handler)
    http_logger.propagate = False
    return http_logger


def resolve_request_id(header_value: str | None) -> str:
    """Validate incoming request IDs to prevent header/log injection or generate one."""
    if header_value and _REQUEST_ID_PATTERN.fullmatch(header_value):
        return header_value
    return uuid.uuid4().hex


def _resolve_log_path(request: Request) -> str:
    """Prefer FastAPI route templates to avoid logging PII from path parameters."""
    if request.url.path.startswith("/static/"):
        return "/static/{path}"
    route_name = get_route_name(request, should_include_root_path=False)
    if route_name:
        return route_name
    return request.url.path


def register_request_logging_middleware(application: FastAPI) -> None:
    """Register HTTP request middleware emitting structured logs and X-Request-ID."""
    http_logger = logging.getLogger(HTTP_LOGGER_NAME)

    @application.middleware("http")
    async def log_http_requests(request: Request, call_next):
        request_id = resolve_request_id(request.headers.get(REQUEST_ID_HEADER))
        request.state.request_id = request_id
        start_time = time.perf_counter()
        status_code = 500

        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers[REQUEST_ID_HEADER] = request_id
            return response
        finally:
            duration_ms = round((time.perf_counter() - start_time) * 1000, 2)
            http_logger.info(
                "http_request",
                extra={
                    "request_id": request_id,
                    "method": request.method,
                    "path": _resolve_log_path(request),
                    "status_code": status_code,
                    "duration_ms": duration_ms,
                },
            )


def setup_metrics(application: FastAPI) -> Instrumentator:
    """Expose Prometheus HTTP metrics grouped by route template at GET /metrics."""
    registry = CollectorRegistry()
    instrumentator = Instrumentator(
        should_group_status_codes=False,
        should_ignore_untemplated=True,
        should_respect_env_var=False,
        excluded_handlers=["/metrics"],
        registry=registry,
    )
    return instrumentator.instrument(application).expose(
        application, endpoint="/metrics", include_in_schema=False
    )


def _build_otlp_traces_endpoint(endpoint: str) -> str:
    """Ensure OTLP/HTTP base URLs include the standard /v1/traces signal path."""
    normalized = endpoint.rstrip("/")
    if normalized.endswith("/v1/traces"):
        return normalized
    return f"{normalized}/v1/traces"


def setup_tracing(application: FastAPI) -> TracerProvider | None:
    """Configure OTLP tracing when enabled, degrading silently to no-op otherwise."""
    endpoint = settings.OTEL_EXPORTER_OTLP_ENDPOINT.strip()
    if not endpoint:
        application.state.tracer_provider = None
        return None

    parsed = urlparse(endpoint)
    if parsed.scheme not in _ALLOWED_OTLP_SCHEMES or not parsed.netloc:
        logger.warning(
            "Invalid OTEL_EXPORTER_OTLP_ENDPOINT scheme or host; tracing disabled."
        )
        application.state.tracer_provider = None
        return None

    traces_endpoint = _build_otlp_traces_endpoint(endpoint)
    resource = Resource.create({"service.name": settings.OTEL_SERVICE_NAME})
    provider = TracerProvider(resource=resource)
    exporter = OTLPSpanExporter(endpoint=traces_endpoint)
    provider.add_span_processor(BatchSpanProcessor(exporter))

    FastAPIInstrumentor.instrument_app(
        application,
        tracer_provider=provider,
        excluded_urls="/metrics,/health",
    )
    application.state.tracer_provider = provider
    return provider


def shutdown_tracing(application: FastAPI) -> None:
    """Uninstrument FastAPI and shut down the configured tracer provider if active."""
    provider = getattr(application.state, "tracer_provider", None)
    if provider is not None:
        FastAPIInstrumentor.uninstrument_app(application)
        provider.shutdown()
        application.state.tracer_provider = None
