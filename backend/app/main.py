from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from slowapi.errors import RateLimitExceeded
from starlette.middleware.sessions import SessionMiddleware
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.api.routers.auth import router as auth_router
from app.api.routers.health import router as health_router
from app.api.routers.movimentacao import router as movimentacao_router
from app.api.routers.pessoas import router as pessoas_router
from app.core.config import settings
from app.core.observability import (
    configure_logging,
    register_request_logging_middleware,
    setup_metrics,
    setup_tracing,
    shutdown_tracing,
)
from app.core.rate_limit import limiter, rate_limit_exceeded_handler

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Manage startup and graceful teardown of application resources."""
    yield
    shutdown_tracing(application)


def create_app() -> FastAPI:
    """Create and configure the FastAPI application instance."""
    configure_logging()
    is_production = settings.ENVIRONMENT == "production"
    application = FastAPI(
        title=settings.PROJECT_NAME,
        description=(
            "API para identificação e controle de acesso dos pessoas internos "
            "do IFPE Campus Belo Jardim."
        ),
        version="1.0.0",
        docs_url=None if is_production else "/docs",
        redoc_url=None if is_production else "/redoc",
        openapi_url=None if is_production else "/openapi.json",
        lifespan=lifespan,
    )

    application.state.limiter = limiter
    application.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)

    application.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.FRONTEND_URL],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.add_middleware(
        SessionMiddleware,
        secret_key=settings.SECRET_KEY,
        https_only=settings.ENVIRONMENT == "production",
        same_site="lax",
    )

    application.include_router(health_router)
    application.include_router(auth_router, prefix="/api/v1/auth")
    application.include_router(pessoas_router, prefix="/api/v1")
    application.include_router(
        movimentacao_router, prefix="/api/v1/movimentacao", tags=["Catraca"]
    )

    (STATIC_DIR / "photos").mkdir(parents=True, exist_ok=True)
    application.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    @application.middleware("http")
    async def add_security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        if settings.ENVIRONMENT == "production" or request.url.scheme == "https":
            response.headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )

        if request.url.path.startswith("/static/"):
            response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
            response.headers["Cache-Control"] = "public, max-age=86400"
        else:
            response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
        return response

    @application.get(
        "/",
        summary="Status da API",
        status_code=status.HTTP_200_OK,
        tags=["Root"],
    )
    def root():
        return {
            "status": "online",
            "message": f"{settings.PROJECT_NAME} está em execução.",
            "docs": "/docs",
            "health": "/health",
        }

    setup_metrics(application)
    register_request_logging_middleware(application)
    setup_tracing(application)

    # Register ProxyHeadersMiddleware last (LIFO) so it runs outermost and
    # rewrites request.url.scheme/client before downstream middlewares inspect them.
    application.add_middleware(
        ProxyHeadersMiddleware,
        trusted_hosts=settings.trusted_proxy_hosts_list,
    )

    return application


app = create_app()
