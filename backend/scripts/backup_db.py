#!/usr/bin/env python3
"""Automated PostgreSQL backup utility with compression, retention, and S3 upload."""

from __future__ import annotations

import datetime
import logging
import os
import shutil
import subprocess
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

# Ensure `app` is importable when executed as `python scripts/backup_db.py`.
BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.append(str(BACKEND_ROOT))

DEFAULT_POSTGRES_HOST = "localhost"
DEFAULT_POSTGRES_PORT = 5432
DEFAULT_BACKUP_DIR = "./backups"
DEFAULT_RETENTION_DAYS = 7
DEFAULT_S3_REGION = "sa-saopaulo-1"
DEFAULT_S3_PREFIX = "backups"
BACKUP_FILENAME_PREFIX = "backup_carteira_"
MANAGED_BACKUP_PATTERNS = (
    f"{BACKUP_FILENAME_PREFIX}*.dump",
    f"{BACKUP_FILENAME_PREFIX}*.sql.gz",
)
SUPPORTED_POSTGRES_SCHEMES = frozenset(
    {
        "postgres",
        "postgresql",
        "postgresql+psycopg",
        "postgresql+psycopg2",
        "postgresql+asyncpg",
    }
)
FALSE_ENV_VALUES = frozenset({"0", "false", "no", "off"})
TRUE_ENV_VALUES = frozenset({"1", "true", "yes", "on"})

logger = logging.getLogger("backup_db")


class BackupError(RuntimeError):
    """Raised when database backup execution, validation, or upload fails."""


@dataclass(frozen=True)
class DatabaseConnectionConfig:
    """Normalized connection parameters required by pg_dump."""

    host: str
    port: int
    database: str
    user: str
    password: str
    sslmode: str | None = None


@dataclass(frozen=True)
class ObjectStorageConfig:
    """S3-compatible OCI Object Storage settings for optional off-site backup."""

    endpoint_url: str
    access_key_id: str
    secret_access_key: str
    bucket_name: str
    region: str = DEFAULT_S3_REGION
    prefix: str = DEFAULT_S3_PREFIX


@dataclass(frozen=True)
class BackupRunResult:
    """Summary returned after a completed backup and retention cycle."""

    backup_path: Path
    size_bytes: int
    pruned_files: tuple[Path, ...]
    uploaded_object_key: str | None = None


def _load_project_settings_env_fallbacks() -> dict[str, str]:
    """Load optional fallback values from app.core.config.settings when available."""
    try:
        from app.core.config import settings
    except Exception:
        return {}

    fallbacks: dict[str, str] = {}
    for key in (
        "DATABASE_URL",
        "S3_ENDPOINT_URL",
        "S3_ACCESS_KEY_ID",
        "S3_SECRET_ACCESS_KEY",
        "S3_BUCKET_NAME",
        "S3_REGION",
    ):
        value = getattr(settings, key, "")
        if value:
            fallbacks[key] = str(value)
    return fallbacks


def _parse_port(raw_port: str | int | None) -> int:
    if raw_port is None or str(raw_port).strip() == "":
        return DEFAULT_POSTGRES_PORT
    try:
        port = int(str(raw_port).strip())
    except ValueError as exc:
        raise ValueError(f"Invalid PostgreSQL port: {raw_port!r}.") from exc
    if not (1 <= port <= 65535):
        raise ValueError(f"PostgreSQL port out of range (1-65535): {port}.")
    return port


def parse_database_url(database_url: str) -> DatabaseConnectionConfig:
    """Extract PostgreSQL connection fields from a SQLAlchemy or libpq URL."""
    cleaned_url = database_url.strip()
    if not cleaned_url:
        raise ValueError("DATABASE_URL cannot be empty.")

    parsed = urlsplit(cleaned_url)
    scheme = parsed.scheme.lower()
    if scheme not in SUPPORTED_POSTGRES_SCHEMES:
        raise ValueError(
            f"Unsupported database URL scheme {parsed.scheme!r}; expected PostgreSQL."
        )

    try:
        raw_port = parsed.port
    except ValueError as exc:
        raise ValueError("Invalid port in DATABASE_URL.") from exc

    host = (parsed.hostname or "").strip()
    database = unquote(parsed.path.lstrip("/")).strip()
    user = unquote(parsed.username or "").strip()
    password = unquote(parsed.password) if parsed.password is not None else ""

    if not host or not database or not user:
        raise ValueError(
            "DATABASE_URL must include non-empty host, user, and database name."
        )

    query_params = parse_qs(parsed.query)
    sslmode_values = query_params.get("sslmode")
    sslmode = sslmode_values[0].strip() if sslmode_values else None

    return DatabaseConnectionConfig(
        host=host,
        port=_parse_port(raw_port),
        database=database,
        user=user,
        password=password,
        sslmode=sslmode or None,
    )


def resolve_database_config(
    env: Mapping[str, str] | None = None,
) -> DatabaseConnectionConfig:
    """Resolve PostgreSQL parameters from DATABASE_URL or POSTGRES_* variables."""
    if env is None:
        raw_env: Mapping[str, str] = os.environ
        has_explicit_env = bool(
            raw_env.get("DATABASE_URL", "").strip()
            or raw_env.get("POSTGRES_DB", "").strip()
            or raw_env.get("POSTGRES_USER", "").strip()
        )
        effective_env: dict[str, str] = {}
        if not has_explicit_env:
            effective_env.update(_load_project_settings_env_fallbacks())
        effective_env.update(raw_env)
    else:
        effective_env = dict(env)

    database_url = effective_env.get("DATABASE_URL", "").strip()
    if database_url:
        return parse_database_url(database_url)

    host = (
        effective_env.get("POSTGRES_HOST", DEFAULT_POSTGRES_HOST).strip()
        or DEFAULT_POSTGRES_HOST
    )
    port = _parse_port(effective_env.get("POSTGRES_PORT"))
    database = effective_env.get("POSTGRES_DB", "").strip()
    user = effective_env.get("POSTGRES_USER", "").strip()
    password = effective_env.get("POSTGRES_PASSWORD", "")
    sslmode = effective_env.get("POSTGRES_SSLMODE", "").strip() or None

    if not database or not user:
        raise ValueError(
            "Database configuration missing: set DATABASE_URL or both "
            "POSTGRES_DB and POSTGRES_USER."
        )

    return DatabaseConnectionConfig(
        host=host,
        port=port,
        database=database,
        user=user,
        password=password,
        sslmode=sslmode,
    )


def resolve_retention_days(env: Mapping[str, str] | None = None) -> int:
    """Parse and validate BACKUP_RETENTION_DAYS (default: 7)."""
    source = os.environ if env is None else env
    raw_value = source.get("BACKUP_RETENTION_DAYS", "").strip()
    if not raw_value:
        return DEFAULT_RETENTION_DAYS

    try:
        retention_days = int(raw_value)
    except ValueError as exc:
        raise ValueError(
            f"Invalid BACKUP_RETENTION_DAYS value: {raw_value!r}."
        ) from exc

    if retention_days < 1:
        raise ValueError("BACKUP_RETENTION_DAYS must be at least 1.")
    return retention_days


def resolve_backup_dir(env: Mapping[str, str] | None = None) -> Path:
    """Resolve target directory from BACKUP_DIR (default: ./backups)."""
    source = os.environ if env is None else env
    raw_dir = source.get("BACKUP_DIR", "").strip() or DEFAULT_BACKUP_DIR
    return Path(raw_dir)


def resolve_object_storage_config(
    env: Mapping[str, str] | None = None,
) -> ObjectStorageConfig | None:
    """Return S3/OCI upload configuration when enabled, or None when disabled."""
    effective_env: dict[str, str] = {}
    if env is None:
        effective_env.update(_load_project_settings_env_fallbacks())
        effective_env.update(os.environ)
    else:
        effective_env.update(env)

    toggle = effective_env.get("BACKUP_UPLOAD_TO_S3", "").strip().lower()
    if toggle and toggle not in (TRUE_ENV_VALUES | FALSE_ENV_VALUES):
        raise ValueError(f"Invalid BACKUP_UPLOAD_TO_S3 value: {toggle!r}.")
    if toggle in FALSE_ENV_VALUES:
        return None

    endpoint_url = effective_env.get("S3_ENDPOINT_URL", "").strip()
    access_key_id = effective_env.get("S3_ACCESS_KEY_ID", "").strip()
    secret_access_key = effective_env.get("S3_SECRET_ACCESS_KEY", "").strip()
    bucket_name = effective_env.get("S3_BUCKET_NAME", "").strip()
    region = (
        effective_env.get("S3_REGION", DEFAULT_S3_REGION).strip() or DEFAULT_S3_REGION
    )
    prefix = (
        effective_env.get("BACKUP_S3_PREFIX", DEFAULT_S3_PREFIX).strip().strip("/")
        or DEFAULT_S3_PREFIX
    )

    has_all_credentials = all(
        (endpoint_url, access_key_id, secret_access_key, bucket_name)
    )
    if not has_all_credentials:
        if toggle in TRUE_ENV_VALUES:
            raise BackupError(
                "BACKUP_UPLOAD_TO_S3 is enabled, but S3_ENDPOINT_URL, "
                "S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, or S3_BUCKET_NAME is missing."
            )
        return None

    return ObjectStorageConfig(
        endpoint_url=endpoint_url,
        access_key_id=access_key_id,
        secret_access_key=secret_access_key,
        bucket_name=bucket_name,
        region=region,
        prefix=prefix,
    )


def build_backup_filename(timestamp: datetime.datetime | None = None) -> str:
    """Build a UTC-stamped backup filename using PostgreSQL custom format."""
    effective_time = timestamp or datetime.datetime.now(datetime.UTC)
    utc_time = effective_time.astimezone(datetime.UTC)
    formatted_ts = utc_time.strftime("%Y%m%d_%H%M%S")
    return f"{BACKUP_FILENAME_PREFIX}{formatted_ts}.dump"


def execute_pg_dump(
    db_config: DatabaseConnectionConfig,
    backup_dir: Path,
    *,
    now_utc: datetime.datetime | None = None,
    base_env: Mapping[str, str] | None = None,
) -> Path:
    """Run pg_dump safely without shell=True or CLI password leakage."""
    pg_dump_binary = shutil.which("pg_dump")
    if not pg_dump_binary:
        raise BackupError(
            "Executable 'pg_dump' was not found in PATH. Install postgresql-client."
        )

    backup_dir.mkdir(parents=True, exist_ok=True)
    backup_path = backup_dir / build_backup_filename(now_utc)

    command = [
        pg_dump_binary,
        "--format=custom",
        "--compress=6",
        "--no-owner",
        "--no-privileges",
        "--host",
        db_config.host,
        "--port",
        str(db_config.port),
        "--username",
        db_config.user,
        "--dbname",
        db_config.database,
        "--file",
        str(backup_path),
    ]

    subprocess_env = dict(os.environ if base_env is None else base_env)
    subprocess_env.pop("PGPASSWORD", None)
    if db_config.password:
        subprocess_env["PGPASSWORD"] = db_config.password
    if db_config.sslmode:
        subprocess_env["PGSSLMODE"] = db_config.sslmode

    try:
        completed = subprocess.run(  # noqa: S603
            command,
            env=subprocess_env,
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as exc:
        backup_path.unlink(missing_ok=True)
        raise BackupError(f"Failed to invoke pg_dump: {exc}") from exc

    if completed.returncode != 0:
        backup_path.unlink(missing_ok=True)
        stderr_summary = (completed.stderr or "").strip() or "unknown pg_dump error"
        raise BackupError(
            f"pg_dump failed with exit code {completed.returncode}: {stderr_summary}"
        )

    if not backup_path.is_file() or backup_path.stat().st_size <= 0:
        backup_path.unlink(missing_ok=True)
        raise BackupError(
            f"Backup validation failed: '{backup_path}' is missing or empty (0 bytes)."
        )

    backup_path.chmod(0o600)
    return backup_path


def apply_retention_policy(
    backup_dir: Path,
    retention_days: int,
    *,
    now_utc: datetime.datetime | None = None,
    protected_file: Path | None = None,
) -> list[Path]:
    """Delete managed backup archives older than retention_days."""
    if retention_days < 1:
        raise ValueError("retention_days must be at least 1.")
    if not backup_dir.exists():
        return []

    reference_time = (now_utc or datetime.datetime.now(datetime.UTC)).astimezone(
        datetime.UTC
    )
    cutoff_epoch = reference_time.timestamp() - (retention_days * 86400)
    resolved_protected = protected_file.resolve() if protected_file else None

    candidate_files: dict[Path, Path] = {}
    for pattern in MANAGED_BACKUP_PATTERNS:
        for file_path in backup_dir.glob(pattern):
            if file_path.is_file():
                candidate_files[file_path.resolve()] = file_path

    deleted_files: list[Path] = []
    for resolved_path, original_path in sorted(candidate_files.items()):
        if resolved_protected and resolved_path == resolved_protected:
            continue
        if original_path.stat().st_mtime < cutoff_epoch:
            original_path.unlink(missing_ok=True)
            deleted_files.append(original_path)

    return deleted_files


def upload_backup_to_object_storage(
    backup_path: Path,
    storage_config: ObjectStorageConfig,
) -> str:
    """Upload a verified backup file to OCI / S3-compatible object storage."""
    try:
        import boto3
        from botocore.client import Config
    except ImportError as exc:
        raise BackupError(
            "boto3 is required when S3 backup upload is enabled."
        ) from exc

    object_key = f"{storage_config.prefix}/{backup_path.name}"
    try:
        s3_client = boto3.client(
            "s3",
            endpoint_url=storage_config.endpoint_url,
            aws_access_key_id=storage_config.access_key_id,
            aws_secret_access_key=storage_config.secret_access_key,
            region_name=storage_config.region,
            config=Config(signature_version="s3v4"),
        )
        with backup_path.open("rb") as backup_stream:
            s3_client.put_object(
                Bucket=storage_config.bucket_name,
                Key=object_key,
                Body=backup_stream,
                ContentType="application/octet-stream",
            )
    except Exception as exc:
        raise BackupError(
            f"Failed to upload backup '{backup_path.name}' to object storage: {exc}"
        ) from exc

    return object_key


def run_backup(
    env: Mapping[str, str] | None = None,
    *,
    now_utc: datetime.datetime | None = None,
) -> BackupRunResult:
    """Execute full backup workflow: dump, validate, upload (optional), and prune."""
    db_config = resolve_database_config(env)
    backup_dir = resolve_backup_dir(env)
    retention_days = resolve_retention_days(env)
    storage_config = resolve_object_storage_config(env)

    logger.info(
        "Starting PostgreSQL backup for database '%s' on %s:%d.",
        db_config.database,
        db_config.host,
        db_config.port,
    )
    backup_path = execute_pg_dump(
        db_config,
        backup_dir,
        now_utc=now_utc,
        base_env=env,
    )
    size_bytes = backup_path.stat().st_size
    logger.info(
        "Backup created successfully: %s (%d bytes).",
        backup_path,
        size_bytes,
    )

    uploaded_object_key: str | None = None
    if storage_config is not None:
        uploaded_object_key = upload_backup_to_object_storage(
            backup_path,
            storage_config,
        )
        logger.info(
            "Uploaded backup to bucket '%s' at key '%s'.",
            storage_config.bucket_name,
            uploaded_object_key,
        )

    pruned_files = apply_retention_policy(
        backup_dir,
        retention_days,
        now_utc=now_utc,
        protected_file=backup_path,
    )
    if pruned_files:
        logger.info(
            "Retention policy (%d days) removed %d expired backup(s).",
            retention_days,
            len(pruned_files),
        )

    return BackupRunResult(
        backup_path=backup_path,
        size_bytes=size_bytes,
        pruned_files=tuple(pruned_files),
        uploaded_object_key=uploaded_object_key,
    )


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint returning 0 on success and non-zero on failure."""
    _ = argv
    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        )

    try:
        run_backup()
    except (BackupError, ValueError) as exc:
        logger.error("Database backup failed: %s", exc)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
