import datetime
import hashlib
import logging
import secrets
import smtplib
from email.message import EmailMessage
from urllib.parse import urlencode

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.password_reset_token import PasswordResetToken
from app.models.pessoa import Pessoa
from app.models.usuario import UsuarioSistema

ACCOUNT_TYPE_OPERATOR = "operador"
ACCOUNT_TYPE_PERSON = "pessoa"
logger = logging.getLogger(__name__)


def hash_reset_token(raw_token: str) -> str:
    """Return the SHA-256 hex digest of a raw password reset token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _invalid_reset_token_error() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Token de redefinição inválido ou expirado.",
    )


def resolve_account_by_identifier(
    db: Session, identifier: str
) -> tuple[str, UsuarioSistema | Pessoa] | None:
    """Resolve an active operator or person matching the provided identifier."""
    normalized = identifier.strip()
    if not normalized:
        return None

    operator = (
        db.query(UsuarioSistema)
        .filter(
            func.lower(UsuarioSistema.login) == normalized.lower(),
            UsuarioSistema.deleted_at.is_(None),
        )
        .first()
    )
    if operator is not None:
        return ACCOUNT_TYPE_OPERATOR, operator

    person = (
        db.query(Pessoa)
        .filter(Pessoa.matricula == normalized, Pessoa.deleted_at.is_(None))
        .first()
    )
    if person is not None:
        return ACCOUNT_TYPE_PERSON, person

    person_by_email = (
        db.query(Pessoa)
        .filter(
            func.lower(Pessoa.email) == normalized.lower(),
            Pessoa.deleted_at.is_(None),
        )
        .first()
    )
    if person_by_email is not None:
        return ACCOUNT_TYPE_PERSON, person_by_email

    return None


def extract_account_email(account: UsuarioSistema | Pessoa) -> str | None:
    """Extract a deliverable email address from a person or operator record."""
    if isinstance(account, Pessoa):
        stripped = account.email.strip() if account.email else ""
        return stripped or None
    if "@" in account.login:
        return account.login.strip()
    return None


def invalidate_pending_reset_tokens(
    db: Session,
    *,
    account_type: str,
    user_id: int,
    now: datetime.datetime | None = None,
) -> None:
    """Mark pending reset tokens for an account as invalidated without committing."""
    timestamp = now or datetime.datetime.now(datetime.timezone.utc)
    (
        db.query(PasswordResetToken)
        .filter(
            PasswordResetToken.account_type == account_type,
            PasswordResetToken.user_id == user_id,
            PasswordResetToken.used_at.is_(None),
        )
        .update({"used_at": timestamp}, synchronize_session=False)
    )


def create_password_reset_token(
    db: Session,
    *,
    account_type: str,
    user_id: int,
) -> str:
    """Prune expired rows, invalidate pending tokens, and store a new SHA-256 hash."""
    now = datetime.datetime.now(datetime.timezone.utc)
    (
        db.query(PasswordResetToken)
        .filter(PasswordResetToken.expires_at < now)
        .delete(synchronize_session=False)
    )
    invalidate_pending_reset_tokens(
        db,
        account_type=account_type,
        user_id=user_id,
        now=now,
    )

    raw_token = secrets.token_urlsafe(32)
    expires_at = now + datetime.timedelta(
        minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES
    )
    db.add(
        PasswordResetToken(
            token_hash=hash_reset_token(raw_token),
            account_type=account_type,
            user_id=user_id,
            expires_at=expires_at,
        )
    )
    db.commit()
    return raw_token


def consume_password_reset_token(
    db: Session,
    raw_token: str,
) -> tuple[str, UsuarioSistema | Pessoa]:
    """Validate and mark a reset token as consumed, returning its active owner."""
    normalized_token = raw_token.strip()
    if not normalized_token:
        raise _invalid_reset_token_error()

    token_record = (
        db.query(PasswordResetToken)
        .filter(PasswordResetToken.token_hash == hash_reset_token(normalized_token))
        .with_for_update()
        .first()
    )
    now = datetime.datetime.now(datetime.timezone.utc)
    if token_record is None or token_record.used_at is not None:
        raise _invalid_reset_token_error()

    expires_at = token_record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=datetime.timezone.utc)
    if expires_at <= now:
        raise _invalid_reset_token_error()

    model_cls = (
        UsuarioSistema if token_record.account_type == ACCOUNT_TYPE_OPERATOR else Pessoa
    )
    account = (
        db.query(model_cls)
        .filter(
            model_cls.id == token_record.user_id,
            model_cls.deleted_at.is_(None),
            model_cls.status.is_(True),
        )
        .first()
    )
    if account is None:
        raise _invalid_reset_token_error()

    token_record.used_at = now
    return token_record.account_type, account


def send_password_reset_notification(
    *,
    recipient_email: str | None,
    reset_token: str,
    expires_minutes: int,
) -> None:
    """Send reset instructions via SMTP or degrade safely without leaking tokens."""
    smtp_host = settings.SMTP_HOST.strip()
    if not smtp_host or not recipient_email:
        if settings.ENVIRONMENT == "production":
            logger.info("Password reset requested; SMTP delivery unavailable.")
        else:
            logger.debug(
                "Password reset prepared without SMTP (recipient_present=%s).",
                bool(recipient_email),
            )
        return

    frontend_base = settings.FRONTEND_URL.strip().rstrip("/")
    query = urlencode({"token": reset_token})
    reset_url = f"{frontend_base}/redefinir-senha?{query}"

    try:
        email_message = EmailMessage()
        email_message["Subject"] = "Redefinição de Senha — Carteira do Estudante IFPE"
        email_message["From"] = settings.SMTP_FROM_EMAIL
        email_message["To"] = recipient_email
        email_message.set_content(
            "Você solicitou a redefinição de senha da sua conta.\n\n"
            f"Acesse o link abaixo nos próximos {expires_minutes} minutos:\n"
            f"{reset_url}\n\n"
            "Caso não tenha feito esta solicitação, ignore este e-mail."
        )
        with smtplib.SMTP(smtp_host, settings.SMTP_PORT, timeout=10) as client:
            if settings.SMTP_USE_TLS:
                client.starttls()
            if settings.SMTP_USERNAME and settings.SMTP_PASSWORD:
                client.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
            client.send_message(email_message)
    except (OSError, smtplib.SMTPException, ValueError):
        logger.warning("Failed to dispatch password reset email via configured SMTP.")
