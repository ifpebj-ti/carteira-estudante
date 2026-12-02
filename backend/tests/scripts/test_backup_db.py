from __future__ import annotations

import datetime
import os
import subprocess
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from scripts import backup_db
from scripts.backup_db import (
    BackupError,
    DatabaseConnectionConfig,
    ObjectStorageConfig,
    apply_retention_policy,
    execute_pg_dump,
    main,
    parse_database_url,
    resolve_backup_dir,
    resolve_database_config,
    resolve_object_storage_config,
    resolve_retention_days,
    run_backup,
    upload_backup_to_object_storage,
)


def test_parse_database_url_extracts_fields_when_sqlalchemy_url_is_valid() -> None:
    url = (
        "postgresql+psycopg://db_admin:S3cr%40t%3APass@db.internal:5433/"
        "carteira_prod?sslmode=require"
    )

    config = parse_database_url(url)

    assert config == DatabaseConnectionConfig(
        host="db.internal",
        port=5433,
        database="carteira_prod",
        user="db_admin",
        password="S3cr@t:Pass",  # noqa: S106
        sslmode="require",
    )


@pytest.mark.parametrize(
    "invalid_url",
    [
        "",
        "   ",
        "mysql://user:pass@localhost:3306/db",
        "postgresql://user:pass@localhost:5432/",
        "postgresql://:pass@localhost:5432/carteira",
        "postgresql://user:pass@/carteira",
        "postgresql://user:pass@localhost:notaport/carteira",
    ],
)
def test_parse_database_url_raises_value_error_when_url_is_invalid(
    invalid_url: str,
) -> None:
    with pytest.raises(ValueError):
        parse_database_url(invalid_url)


def test_resolve_database_config_falls_back_to_postgres_variables_when_url_unset() -> (
    None
):
    env = {
        "POSTGRES_HOST": "pg-prod.internal",
        "POSTGRES_PORT": "5434",
        "POSTGRES_DB": "carteira_estudantil",
        "POSTGRES_USER": "backup_operator",
        "POSTGRES_PASSWORD": "StrongEnvPassword!99",
        "POSTGRES_SSLMODE": "verify-full",
    }

    config = resolve_database_config(env)

    assert config == DatabaseConnectionConfig(
        host="pg-prod.internal",
        port=5434,
        database="carteira_estudantil",
        user="backup_operator",
        password="StrongEnvPassword!99",  # noqa: S106
        sslmode="verify-full",
    )


def test_resolve_database_config_uses_defaults_and_rejects_missing_or_bad_ports() -> (
    None
):
    minimal_config = resolve_database_config(
        {
            "POSTGRES_DB": "carteira_estudantil",
            "POSTGRES_USER": "postgres",
        }
    )
    assert minimal_config.host == "localhost"
    assert minimal_config.port == 5432
    assert minimal_config.password == ""

    with pytest.raises(ValueError, match="Database configuration missing"):
        resolve_database_config({"POSTGRES_USER": "postgres"})

    with pytest.raises(ValueError, match="Invalid PostgreSQL port"):
        resolve_database_config(
            {
                "POSTGRES_DB": "carteira_estudantil",
                "POSTGRES_USER": "postgres",
                "POSTGRES_PORT": "abc",
            }
        )

    with pytest.raises(ValueError, match="out of range"):
        backup_db._parse_port(70000)


def test_resolve_database_config_loads_settings_fallback_when_env_not_passed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("POSTGRES_DB", raising=False)
    monkeypatch.delenv("POSTGRES_USER", raising=False)
    monkeypatch.setattr(
        backup_db,
        "_load_project_settings_env_fallbacks",
        lambda: {
            "DATABASE_URL": "postgresql://cfg_user:cfg_pw@localhost:5432/cfg_db",
        },
    )

    config = resolve_database_config()

    assert config.user == "cfg_user"
    assert config.database == "cfg_db"


def test_resolve_database_config_prefers_explicit_postgres_env_over_settings_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("POSTGRES_HOST", "db")
    monkeypatch.setenv("POSTGRES_DB", "explicit_db")
    monkeypatch.setenv("POSTGRES_USER", "explicit_user")
    monkeypatch.setenv("POSTGRES_PASSWORD", "explicit_pw")
    monkeypatch.setattr(
        backup_db,
        "_load_project_settings_env_fallbacks",
        lambda: {
            "DATABASE_URL": "postgresql://stale_user:stale_pw@localhost:5432/stale_db",
        },
    )

    config = resolve_database_config()

    assert config.host == "db"
    assert config.database == "explicit_db"
    assert config.user == "explicit_user"


def test_load_project_settings_env_fallbacks_handles_import_success_and_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fallbacks = backup_db._load_project_settings_env_fallbacks()
    assert "DATABASE_URL" in fallbacks

    import builtins

    real_import = builtins.__import__

    def _failing_import(name: str, *args: object, **kwargs: object) -> object:
        if name == "app.core.config":
            raise ImportError("settings unavailable")
        return real_import(name, *args, **kwargs)

    monkeypatch.setattr(builtins, "__import__", _failing_import)
    assert backup_db._load_project_settings_env_fallbacks() == {}


def test_execute_pg_dump_creates_backup_and_passes_password_only_in_env(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secret_password = "TopSecretPgPassword#2026"  # noqa: S105
    db_config = DatabaseConnectionConfig(
        host="db.internal",
        port=5432,
        database="carteira_estudantil",
        user="postgres",
        password=secret_password,
        sslmode="require",
    )
    fixed_time = datetime.datetime(2026, 12, 1, 3, 15, 30, tzinfo=datetime.UTC)
    captured_call: dict[str, object] = {}

    def _fake_subprocess_run(
        command: list[str],
        *,
        env: dict[str, str],
        capture_output: bool,
        text: bool,
        check: bool,
    ) -> subprocess.CompletedProcess[str]:
        captured_call["command"] = command
        captured_call["env"] = env
        captured_call["capture_output"] = capture_output
        captured_call["text"] = text
        captured_call["check"] = check
        output_file = Path(command[command.index("--file") + 1])
        output_file.write_bytes(b"PGDMP-compressed-custom-archive-bytes")
        return subprocess.CompletedProcess(command, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(backup_db.shutil, "which", lambda _: "/usr/bin/pg_dump")
    monkeypatch.setattr(backup_db.subprocess, "run", _fake_subprocess_run)

    backup_path = execute_pg_dump(
        db_config,
        tmp_path / "backups",
        now_utc=fixed_time,
        base_env={"PATH": "/usr/bin", "PGPASSWORD": "stale"},
    )

    assert backup_path.name == "backup_carteira_20261201_031530.dump"
    assert backup_path.is_file()
    assert backup_path.stat().st_size > 0
    assert (backup_path.stat().st_mode & 0o777) == 0o600

    executed_command = captured_call["command"]
    assert isinstance(executed_command, list)
    assert executed_command[0] == "/usr/bin/pg_dump"
    assert "--format=custom" in executed_command
    assert all(secret_password not in arg for arg in executed_command)

    executed_env = captured_call["env"]
    assert isinstance(executed_env, dict)
    assert executed_env["PGPASSWORD"] == secret_password
    assert executed_env["PGSSLMODE"] == "require"


def test_execute_pg_dump_removes_corrupted_file_when_command_returns_nonzero(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_config = DatabaseConnectionConfig(
        host="localhost",
        port=5432,
        database="carteira_estudantil",
        user="postgres",
        password="",
    )
    fixed_time = datetime.datetime(2026, 12, 1, 4, 0, 0, tzinfo=datetime.UTC)

    def _failing_pg_dump(
        command: list[str],
        **_kwargs: object,
    ) -> subprocess.CompletedProcess[str]:
        partial_path = Path(command[command.index("--file") + 1])
        partial_path.write_bytes(b"partial-corrupted-header")
        return subprocess.CompletedProcess(
            command,
            returncode=1,
            stdout="",
            stderr="pg_dump: error: connection to server failed",
        )

    monkeypatch.setattr(backup_db.shutil, "which", lambda _: "/usr/bin/pg_dump")
    monkeypatch.setattr(backup_db.subprocess, "run", _failing_pg_dump)

    with pytest.raises(BackupError, match="pg_dump failed with exit code 1"):
        execute_pg_dump(db_config, tmp_path, now_utc=fixed_time, base_env={})

    assert list(tmp_path.glob("backup_carteira_*")) == []


def test_execute_pg_dump_removes_empty_artifact_when_generated_file_is_zero_bytes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_config = DatabaseConnectionConfig(
        host="localhost",
        port=5432,
        database="carteira_estudantil",
        user="postgres",
        password="",
    )

    def _zero_byte_pg_dump(
        command: list[str],
        **_kwargs: object,
    ) -> subprocess.CompletedProcess[str]:
        empty_path = Path(command[command.index("--file") + 1])
        empty_path.write_bytes(b"")
        return subprocess.CompletedProcess(command, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(backup_db.shutil, "which", lambda _: "/usr/bin/pg_dump")
    monkeypatch.setattr(backup_db.subprocess, "run", _zero_byte_pg_dump)

    with pytest.raises(BackupError, match="missing or empty"):
        execute_pg_dump(db_config, tmp_path, base_env={})

    assert list(tmp_path.glob("backup_carteira_*")) == []


def test_execute_pg_dump_raises_error_when_binary_missing_or_oserror_occurs(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_config = DatabaseConnectionConfig(
        host="localhost",
        port=5432,
        database="carteira_estudantil",
        user="postgres",
        password="",
    )

    monkeypatch.setattr(backup_db.shutil, "which", lambda _: None)
    with pytest.raises(BackupError, match="not found in PATH"):
        execute_pg_dump(db_config, tmp_path)

    monkeypatch.setattr(backup_db.shutil, "which", lambda _: "/usr/bin/pg_dump")

    def _raise_oserror(*_args: object, **_kwargs: object) -> None:
        raise OSError("permission denied")

    monkeypatch.setattr(backup_db.subprocess, "run", _raise_oserror)
    with pytest.raises(BackupError, match="Failed to invoke pg_dump"):
        execute_pg_dump(db_config, tmp_path)


def test_apply_retention_policy_prunes_expired_files_and_keeps_recent_backups(
    tmp_path: Path,
) -> None:
    now_utc = datetime.datetime(2026, 12, 10, 12, 0, 0, tzinfo=datetime.UTC)

    expired_dump = tmp_path / "backup_carteira_20261125_030000.dump"
    expired_sql_gz = tmp_path / "backup_carteira_20261201_030000.sql.gz"
    recent_dump = tmp_path / "backup_carteira_20261208_030000.dump"
    protected_old_dump = tmp_path / "backup_carteira_20261101_030000.dump"
    unrelated_file = tmp_path / "README.txt"

    for path in (
        expired_dump,
        expired_sql_gz,
        recent_dump,
        protected_old_dump,
        unrelated_file,
    ):
        path.write_bytes(b"archive-data")

    ten_days_ago = (now_utc - datetime.timedelta(days=10)).timestamp()
    eight_days_ago = (now_utc - datetime.timedelta(days=8)).timestamp()
    two_days_ago = (now_utc - datetime.timedelta(days=2)).timestamp()

    os.utime(expired_dump, (ten_days_ago, ten_days_ago))
    os.utime(expired_sql_gz, (eight_days_ago, eight_days_ago))
    os.utime(protected_old_dump, (ten_days_ago, ten_days_ago))
    os.utime(unrelated_file, (ten_days_ago, ten_days_ago))
    os.utime(recent_dump, (two_days_ago, two_days_ago))

    deleted = apply_retention_policy(
        tmp_path,
        retention_days=7,
        now_utc=now_utc,
        protected_file=protected_old_dump,
    )

    assert set(deleted) == {expired_dump, expired_sql_gz}
    assert not expired_dump.exists()
    assert not expired_sql_gz.exists()
    assert recent_dump.exists()
    assert protected_old_dump.exists()
    assert unrelated_file.exists()


def test_apply_retention_policy_validates_days_and_missing_directory(
    tmp_path: Path,
) -> None:
    with pytest.raises(ValueError, match="at least 1"):
        apply_retention_policy(tmp_path, retention_days=0)

    assert apply_retention_policy(tmp_path / "nonexistent", retention_days=7) == []


def test_resolve_retention_days_and_backup_dir_validate_configuration() -> None:
    assert resolve_retention_days({}) == 7
    assert resolve_retention_days({"BACKUP_RETENTION_DAYS": "14"}) == 14
    assert resolve_backup_dir({}) == Path("./backups")
    assert resolve_backup_dir({"BACKUP_DIR": "/var/backups/pg"}) == Path(
        "/var/backups/pg"
    )

    with pytest.raises(ValueError, match="Invalid BACKUP_RETENTION_DAYS"):
        resolve_retention_days({"BACKUP_RETENTION_DAYS": "seven"})

    with pytest.raises(ValueError, match="at least 1"):
        resolve_retention_days({"BACKUP_RETENTION_DAYS": "0"})


def test_resolve_object_storage_config_handles_optional_and_forced_modes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(backup_db, "_load_project_settings_env_fallbacks", dict)
    monkeypatch.delenv("S3_ENDPOINT_URL", raising=False)
    assert resolve_object_storage_config() is None
    assert resolve_object_storage_config({}) is None
    assert (
        resolve_object_storage_config(
            {
                "BACKUP_UPLOAD_TO_S3": "false",
                "S3_ENDPOINT_URL": "https://s3.example.com",
                "S3_ACCESS_KEY_ID": "key",
                "S3_SECRET_ACCESS_KEY": "secret",
                "S3_BUCKET_NAME": "bucket",
            }
        )
        is None
    )

    with pytest.raises(ValueError, match="Invalid BACKUP_UPLOAD_TO_S3"):
        resolve_object_storage_config({"BACKUP_UPLOAD_TO_S3": "maybe"})

    with pytest.raises(BackupError, match="BACKUP_UPLOAD_TO_S3 is enabled"):
        resolve_object_storage_config({"BACKUP_UPLOAD_TO_S3": "true"})

    configured = resolve_object_storage_config(
        {
            "S3_ENDPOINT_URL": "https://compat.objectstorage.sa-saopaulo-1.oraclecloud.com",
            "S3_ACCESS_KEY_ID": "ak_test",
            "S3_SECRET_ACCESS_KEY": "sk_test",
            "S3_BUCKET_NAME": "carteira-backups",
            "BACKUP_S3_PREFIX": "/db-dumps/",
        }
    )
    assert configured == ObjectStorageConfig(
        endpoint_url="https://compat.objectstorage.sa-saopaulo-1.oraclecloud.com",
        access_key_id="ak_test",
        secret_access_key="sk_test",  # noqa: S106
        bucket_name="carteira-backups",
        region="sa-saopaulo-1",
        prefix="db-dumps",
    )


def test_upload_backup_to_object_storage_uploads_stream_and_wraps_errors(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sample_backup = tmp_path / "backup_carteira_20261201_030000.dump"
    sample_backup.write_bytes(b"PGDMP-payload")
    storage_config = ObjectStorageConfig(
        endpoint_url="https://s3.example.com",
        access_key_id="key",
        secret_access_key="secret",  # noqa: S106
        bucket_name="backups-bucket",
    )

    mock_client = MagicMock()
    import boto3

    monkeypatch.setattr(boto3, "client", MagicMock(return_value=mock_client))
    key = upload_backup_to_object_storage(sample_backup, storage_config)

    assert key == "backups/backup_carteira_20261201_030000.dump"
    mock_client.put_object.assert_called_once()

    mock_client.put_object.side_effect = RuntimeError("network timeout")
    with pytest.raises(BackupError, match="Failed to upload backup"):
        upload_backup_to_object_storage(sample_backup, storage_config)


def test_run_backup_and_main_execute_end_to_end_and_report_exit_codes(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now_utc = datetime.datetime(2026, 12, 1, 3, 0, 0, tzinfo=datetime.UTC)
    expired_file = tmp_path / "backup_carteira_20261115_030000.dump"
    expired_file.write_bytes(b"old-dump")
    old_ts = (now_utc - datetime.timedelta(days=10)).timestamp()
    os.utime(expired_file, (old_ts, old_ts))

    def _ok_pg_dump(
        command: list[str],
        **_kwargs: object,
    ) -> subprocess.CompletedProcess[str]:
        out_path = Path(command[command.index("--file") + 1])
        out_path.write_bytes(b"PGDMP-fresh-backup")
        return subprocess.CompletedProcess(command, returncode=0, stdout="", stderr="")

    monkeypatch.setattr(backup_db.shutil, "which", lambda _: "/usr/bin/pg_dump")
    monkeypatch.setattr(backup_db.subprocess, "run", _ok_pg_dump)
    monkeypatch.setattr(
        backup_db,
        "upload_backup_to_object_storage",
        lambda path, _cfg: f"backups/{path.name}",
    )

    result = run_backup(
        {
            "DATABASE_URL": "postgresql://postgres:pw@localhost:5432/carteira",
            "BACKUP_DIR": str(tmp_path),
            "BACKUP_RETENTION_DAYS": "7",
            "S3_ENDPOINT_URL": "https://s3.example.com",
            "S3_ACCESS_KEY_ID": "key",
            "S3_SECRET_ACCESS_KEY": "secret",
            "S3_BUCKET_NAME": "bucket",
        },
        now_utc=now_utc,
    )

    assert result.backup_path.is_file()
    assert result.size_bytes == len(b"PGDMP-fresh-backup")
    assert result.pruned_files == (expired_file,)
    assert result.uploaded_object_key == f"backups/{result.backup_path.name}"

    monkeypatch.setattr(
        backup_db,
        "run_backup",
        lambda: SimpleNamespace(backup_path=result.backup_path),
    )
    assert main([]) == 0

    def _fail_run_backup() -> None:
        raise BackupError("simulated failure")

    monkeypatch.setattr(backup_db, "run_backup", _fail_run_backup)
    assert main([]) == 1
