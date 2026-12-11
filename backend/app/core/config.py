from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    PROJECT_NAME: str = "API - Carteira Estudantil IFPE"
    API_V1_STR: str = "/api/v1"
    ENVIRONMENT: str = "development"
    SEED_DEFAULT_PASSWORD: str | None = None
    DATABASE_URL: str
    SECRET_KEY: str
    FRONTEND_URL: str = "http://localhost:3000"

    COOKIE_DOMAIN: str | None = None
    TRUSTED_PROXY_HOSTS: str = "127.0.0.1"
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_ALLOWED_DOMAINS: str = "ifpe.edu.br,gmail.com,hotmail.com"

    S3_ENDPOINT_URL: str = ""
    S3_ACCESS_KEY_ID: str = ""
    S3_SECRET_ACCESS_KEY: str = ""
    S3_BUCKET_NAME: str = ""
    S3_REGION: str = "sa-saopaulo-1"
    S3_PUBLIC_BASE_URL: str = ""

    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440
    QR_CODE_EXPIRE_SECONDS: int = 180
    MAX_PHOTO_UPLOAD_BYTES: int = 5 * 1024 * 1024
    MAX_BATCH_UPLOAD_BYTES: int = 10 * 1024 * 1024
    MAX_BATCH_IMPORT_ROWS: int = 5000
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_AUTH: str = "5/minute"
    RATE_LIMIT_PERSON_READ: str = "30/minute"
    RATE_LIMIT_PASSWORD_RECOVERY: str = Field(default="3/minute")
    PASSWORD_RESET_EXPIRE_MINUTES: int = 30
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = Field(default="")
    SMTP_FROM_EMAIL: str = "noreply@belojardim.ifpe.edu.br"
    SMTP_USE_TLS: bool = True
    LOG_FORMAT: str = "json"
    OTEL_SERVICE_NAME: str = "carteira-estudante-backend"
    OTEL_EXPORTER_OTLP_ENDPOINT: str = ""

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    @property
    def trusted_proxy_hosts_list(self) -> list[str]:
        """Parse comma-separated proxy hosts and CIDRs into a stripped list."""
        return [
            host.strip() for host in self.TRUSTED_PROXY_HOSTS.split(",") if host.strip()
        ]


settings = Settings()
