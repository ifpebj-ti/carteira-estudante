import datetime
import logging
from enum import StrEnum
from typing import Any
from urllib.parse import urlencode

import jwt
from authlib.integrations.starlette_client import OAuth
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Request,
    Response,
    status,
)
from fastapi.responses import RedirectResponse
from pwdlib.exceptions import UnknownHashError
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.dependencies.security import (
    RoleChecker,
    get_current_actor,
    get_current_person,
    get_current_user,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.rate_limit import (
    get_auth_rate_limit,
    get_password_recovery_rate_limit,
    limiter,
)
from app.core.security import (
    DUMMY_PASSWORD_HASH,
    get_password_hash,
    verify_password,
)
from app.models.enums import PerfilOperador
from app.models.pessoa import Pessoa
from app.models.usuario import UsuarioSistema
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    ResetPasswordRequest,
    TokenResponse,
)
from app.schemas.pessoa import PessoaMeResponse, PessoaResponse
from app.schemas.usuario import UsuarioResponse
from app.services.movimentacao_service import build_person_movement_responses
from app.services.password_reset_service import (
    ACCOUNT_TYPE_OPERATOR,
    ACCOUNT_TYPE_PERSON,
    consume_password_reset_token,
    create_password_reset_token,
    extract_account_email,
    invalidate_pending_reset_tokens,
    resolve_account_by_identifier,
    send_password_reset_notification,
)
from app.services.qr_crypto_service import generate_qr_token

router = APIRouter(tags=["Auth"])
logger = logging.getLogger(__name__)
MAX_BCRYPT_PASSWORD_BYTES = 72
AUTH_COOKIE_NAME = "access_token"
AUTH_COOKIE_PATH = "/"


class GoogleSsoErrorCode(StrEnum):
    """Controlled error codes returned to the frontend login UI after Google SSO."""

    ACCESS_DENIED = "access_denied"
    OAUTH_FAILED = "oauth_failed"
    UNVERIFIED_EMAIL = "unverified_email"
    UNAUTHORIZED_DOMAIN = "unauthorized_domain"
    USER_NOT_FOUND = "user_not_found"
    USER_INACTIVE = "user_inactive"


def _get_allowed_google_domains() -> tuple[str, ...]:
    raw_domains = settings.GOOGLE_ALLOWED_DOMAINS.split(",")
    return tuple(
        domain.strip().lstrip(".").lower()
        for domain in raw_domains
        if domain.strip().lstrip(".")
    )


def _is_allowed_google_domain(email: str) -> bool:
    allowed_domains = _get_allowed_google_domains()
    if not allowed_domains:
        return True

    local_part, separator, domain = email.strip().lower().rpartition("@")
    if not local_part or not separator or not domain:
        return False

    return any(
        domain == allowed or domain.endswith(f".{allowed}")
        for allowed in allowed_domains
    )


def _build_frontend_login_error_redirect(
    error_code: GoogleSsoErrorCode,
) -> RedirectResponse:
    base_url = settings.FRONTEND_URL.strip().rstrip("/")
    query = urlencode({"error": error_code.value})
    redirect_resp = RedirectResponse(
        url=f"{base_url}/?{query}",
        status_code=status.HTTP_302_FOUND,
    )
    # Clear any prior session cookie so frontend proxy does not bypass the login alert.
    _clear_auth_cookie(redirect_resp)
    return redirect_resp


oauth = OAuth()
oauth.register(
    name="google",
    client_id=settings.GOOGLE_CLIENT_ID,
    client_secret=settings.GOOGLE_CLIENT_SECRET,
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_kwargs={
        "scope": "openid email profile",
    },
)


def create_access_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(
        minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
    )
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def _verify_stored_password(plain_password: str, stored_hash: str | None) -> bool:
    if (
        not stored_hash
        or len(plain_password.encode("utf-8")) > MAX_BCRYPT_PASSWORD_BYTES
    ):
        verify_password("", DUMMY_PASSWORD_HASH)
        return False
    try:
        return verify_password(plain_password, stored_hash)
    except UnknownHashError:
        verify_password("", DUMMY_PASSWORD_HASH)
        return False


def _auth_cookie_common_kwargs() -> dict[str, Any]:
    return {
        "key": AUTH_COOKIE_NAME,
        "path": AUTH_COOKIE_PATH,
        "domain": settings.COOKIE_DOMAIN,
        "secure": settings.ENVIRONMENT == "production",
        "httponly": True,
        "samesite": "lax",
    }


def _set_auth_cookie(response: Response, access_token: str) -> None:
    response.set_cookie(
        value=access_token,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        **_auth_cookie_common_kwargs(),
    )


def _clear_auth_cookie(response: Response) -> None:
    response.delete_cookie(**_auth_cookie_common_kwargs())


def _revoke_current_session(request: Request, db: Session) -> None:
    try:
        actor = get_current_actor(request=request, db=db)
    except HTTPException:
        return
    actor.token_version += 1
    db.commit()


def _find_active_person_by_identifier(db: Session, identifier: str) -> Pessoa | None:
    normalized = identifier.strip()
    if not normalized:
        return None

    person = (
        db.query(Pessoa)
        .filter(Pessoa.matricula == normalized, Pessoa.deleted_at.is_(None))
        .first()
    )
    if person:
        return person

    return (
        db.query(Pessoa)
        .filter(
            func.lower(Pessoa.email) == normalized.lower(),
            Pessoa.deleted_at.is_(None),
        )
        .first()
    )


def _extract_enum_value(value: object) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _issue_login_response(
    account: UsuarioSistema | Pessoa | None,
    password: str,
    response: Response,
    *,
    account_type: str,
    role_attr: str,
    identity_claim: tuple[str, str],
    inactive_detail: str,
) -> TokenResponse:
    stored_hash = account.senha_hash if account else None
    password_valid = _verify_stored_password(password, stored_hash)
    if not account or not password_valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credenciais inválidas",
        )
    if not account.status:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=inactive_detail,
        )

    role_value = _extract_enum_value(getattr(account, role_attr))
    claim_key, attr_name = identity_claim
    access_token = create_access_token(
        {
            "sub": str(account.id),
            claim_key: getattr(account, attr_name),
            "role": role_value,
            "account_type": account_type,
            "tv": account.token_version,
        }
    )
    _set_auth_cookie(response, access_token)

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",  # noqa: S106
        account_type=account_type,
        role=role_value,
    )


def _authenticate_operator(
    operator: UsuarioSistema, password: str, response: Response
) -> TokenResponse:
    return _issue_login_response(
        operator,
        password,
        response,
        account_type="operador",
        role_attr="perfil",
        identity_claim=("login", "login"),
        inactive_detail="Acesso Negado. Usuário inativo.",
    )


def _authenticate_person(
    person: Pessoa | None, password: str, response: Response
) -> TokenResponse:
    return _issue_login_response(
        person,
        password,
        response,
        account_type="pessoa",
        role_attr="tipo_vinculo",
        identity_claim=("matricula", "matricula"),
        inactive_detail="Acesso Negado. Carteira digital inativa.",
    )


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Login manual para operadores e titulares",
)
@limiter.limit(get_auth_rate_limit)
def login_manual(
    request: Request,
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    login_id = payload.login.strip()
    if not login_id:
        return _authenticate_person(None, payload.senha, response)

    operator = (
        db.query(UsuarioSistema)
        .filter(
            UsuarioSistema.login == login_id,
            UsuarioSistema.deleted_at.is_(None),
        )
        .first()
    )
    if operator:
        return _authenticate_operator(operator, payload.senha, response)

    person = _find_active_person_by_identifier(db, login_id)
    return _authenticate_person(person, payload.senha, response)


@router.post(
    "/pessoa/login",
    response_model=TokenResponse,
    summary="Login manual exclusivo para titulares da carteira",
)
@limiter.limit(get_auth_rate_limit)
def login_person(
    request: Request,
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    person = _find_active_person_by_identifier(db, payload.login)
    return _authenticate_person(person, payload.senha, response)


@router.get("/login/google")
@limiter.limit(get_auth_rate_limit)
async def login_google(request: Request):
    redirect_uri = request.url_for("auth_callback")

    if settings.ENVIRONMENT == "production":
        redirect_uri = redirect_uri.replace(scheme="https")

    try:
        return await oauth.google.authorize_redirect(
            request, str(redirect_uri), prompt="select_account"
        )
    except Exception:
        logger.warning("Google SSO authorization redirect failed.", exc_info=True)
        return _build_frontend_login_error_redirect(GoogleSsoErrorCode.OAUTH_FAILED)


@router.get("/callback")
@limiter.limit(get_auth_rate_limit)
async def auth_callback(
    request: Request, response: Response, db: Session = Depends(get_db)
):
    google_error = request.query_params.get("error")
    if google_error:
        error_code = (
            GoogleSsoErrorCode.ACCESS_DENIED
            if google_error.strip().lower() == GoogleSsoErrorCode.ACCESS_DENIED.value
            else GoogleSsoErrorCode.OAUTH_FAILED
        )
        logger.warning("Google SSO returned provider error code=%r.", google_error)
        return _build_frontend_login_error_redirect(error_code)

    try:
        token = await oauth.google.authorize_access_token(request)
        user_info = token.get("userinfo")
    except Exception:
        logger.warning("Google SSO token exchange failed.", exc_info=True)
        return _build_frontend_login_error_redirect(GoogleSsoErrorCode.OAUTH_FAILED)

    raw_email = (user_info or {}).get("email")
    normalized_email = str(raw_email).strip().lower() if raw_email else ""
    if not normalized_email:
        logger.warning("Google SSO userinfo did not include an email address.")
        return _build_frontend_login_error_redirect(GoogleSsoErrorCode.OAUTH_FAILED)

    email_verified = user_info.get("email_verified")
    if email_verified is False or (
        isinstance(email_verified, str) and email_verified.strip().lower() == "false"
    ):
        logger.warning("Google SSO rejected unverified email address.")
        return _build_frontend_login_error_redirect(GoogleSsoErrorCode.UNVERIFIED_EMAIL)

    if not _is_allowed_google_domain(normalized_email):
        logger.warning("Google SSO rejected unauthorized email domain.")
        return _build_frontend_login_error_redirect(
            GoogleSsoErrorCode.UNAUTHORIZED_DOMAIN
        )

    frontend_base = settings.FRONTEND_URL.strip().rstrip("/")
    operator = (
        db.query(UsuarioSistema)
        .filter(
            func.lower(UsuarioSistema.login) == normalized_email,
            UsuarioSistema.deleted_at.is_(None),
        )
        .first()
    )

    if operator:
        if not operator.status:
            logger.warning("Google SSO login rejected: operator is inactive.")
            return _build_frontend_login_error_redirect(
                GoogleSsoErrorCode.USER_INACTIVE
            )

        role_value = _extract_enum_value(operator.perfil)
        access_token = create_access_token(
            {
                "sub": str(operator.id),
                "email": operator.login,
                "perfil": role_value,
                "role": role_value,
                "account_type": "operador",
                "tv": operator.token_version,
            }
        )
        target_path = (
            "/mobile/leitor"
            if role_value == PerfilOperador.PORTEIRO.value
            else "/admin"
        )
        redirect_resp = RedirectResponse(url=f"{frontend_base}{target_path}")
        _set_auth_cookie(redirect_resp, access_token)
        return redirect_resp

    person = (
        db.query(Pessoa)
        .filter(
            func.lower(Pessoa.email) == normalized_email,
            Pessoa.deleted_at.is_(None),
        )
        .first()
    )

    if not person:
        logger.warning("Google SSO login rejected: account not registered.")
        return _build_frontend_login_error_redirect(GoogleSsoErrorCode.USER_NOT_FOUND)

    if not person.status:
        logger.warning("Google SSO login rejected: person account is inactive.")
        return _build_frontend_login_error_redirect(GoogleSsoErrorCode.USER_INACTIVE)

    role_value = _extract_enum_value(person.tipo_vinculo)
    access_token = create_access_token(
        {
            "sub": str(person.id),
            "matricula": person.matricula,
            "email": person.email,
            "role": role_value,
            "account_type": "pessoa",
            "tv": person.token_version,
        }
    )
    redirect_resp = RedirectResponse(url=f"{frontend_base}/mobile/aluno")
    _set_auth_cookie(redirect_resp, access_token)
    return redirect_resp


def _apply_new_password_and_revoke_sessions(
    account: UsuarioSistema | Pessoa,
    new_password: str,
    response: Response,
    db: Session,
) -> None:
    account.senha_hash = get_password_hash(new_password)
    account.token_version += 1
    db.commit()
    _clear_auth_cookie(response)


@router.post(
    "/change-password",
    response_model=MessageResponse,
    summary="Alterar senha da conta autenticada e revogar sessões anteriores",
)
@limiter.limit(get_auth_rate_limit)
def change_password(
    request: Request,
    payload: ChangePasswordRequest,
    response: Response,
    current_actor: UsuarioSistema | Pessoa = Depends(get_current_actor),
    db: Session = Depends(get_db),
) -> MessageResponse:
    if not _verify_stored_password(payload.current_password, current_actor.senha_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Senha atual incorreta.",
        )

    account_type = (
        ACCOUNT_TYPE_OPERATOR
        if isinstance(current_actor, UsuarioSistema)
        else ACCOUNT_TYPE_PERSON
    )
    invalidate_pending_reset_tokens(
        db,
        account_type=account_type,
        user_id=current_actor.id,
    )
    _apply_new_password_and_revoke_sessions(
        current_actor, payload.new_password, response, db
    )
    logger.info(
        "password_changed",
        extra={"account_type": account_type, "actor_id": current_actor.id},
    )
    return MessageResponse(message="Senha alterada com sucesso. Faça login novamente.")


@router.post(
    "/forgot-password",
    response_model=MessageResponse,
    summary="Solicitar redefinição de senha (anti-enumeração)",
)
@limiter.limit(get_password_recovery_rate_limit)
def forgot_password(
    request: Request,
    payload: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> MessageResponse:
    resolved = resolve_account_by_identifier(db, payload.identifier)
    if resolved is not None:
        account_type, account = resolved
        if account.status:
            raw_token = create_password_reset_token(
                db,
                account_type=account_type,
                user_id=account.id,
            )
            background_tasks.add_task(
                send_password_reset_notification,
                recipient_email=extract_account_email(account),
                reset_token=raw_token,
                expires_minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES,
            )

    return MessageResponse(
        message=(
            "Se a conta existir e estiver ativa, enviaremos as instruções "
            "para redefinição de senha."
        )
    )


@router.post(
    "/reset-password",
    response_model=MessageResponse,
    summary="Redefinir senha com token de recuperação de uso único",
)
@limiter.limit(get_password_recovery_rate_limit)
def reset_password(
    request: Request,
    payload: ResetPasswordRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> MessageResponse:
    account_type, account = consume_password_reset_token(db, payload.token)
    _apply_new_password_and_revoke_sessions(account, payload.new_password, response, db)
    logger.info(
        "password_reset_completed",
        extra={"account_type": account_type, "actor_id": account.id},
    )
    return MessageResponse(
        message="Senha redefinida com sucesso. Faça login com a nova senha."
    )


@router.get("/logout")
def logout_redirect(request: Request, db: Session = Depends(get_db)):
    _revoke_current_session(request, db)
    frontend_url = f"{settings.FRONTEND_URL.rstrip('/')}/"
    redirect_resp = RedirectResponse(url=frontend_url)
    _clear_auth_cookie(redirect_resp)
    return redirect_resp


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    _revoke_current_session(request, db)
    _clear_auth_cookie(response)
    return {"message": "Logout realizado com sucesso."}


@router.get("/me")
async def get_me(current_user: UsuarioSistema = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "nome": current_user.nome,
        "email": current_user.login,
        "perfil": current_user.perfil,
    }


@router.get(
    "/pessoa/me",
    response_model=PessoaMeResponse,
    summary="Perfil e QR Code dinâmico do titular autenticado",
)
def get_person_me(current_person: Pessoa = Depends(get_current_person)):
    base_data = PessoaResponse.model_validate(current_person).model_dump()
    return PessoaMeResponse(
        **base_data,
        movimentacoes=build_person_movement_responses(current_person.movimentacoes),
        qr_token=generate_qr_token(current_person.id),
        qr_expires_in=settings.QR_CODE_EXPIRE_SECONDS,
    )


@router.get(
    "/usuarios",
    response_model=list[UsuarioResponse],
    summary="Listar operadores do sistema",
    dependencies=[Depends(RoleChecker([PerfilOperador.ADMIN]))],
)
async def list_operators(
    db: Session = Depends(get_db),
    admin_user: UsuarioSistema = Depends(RoleChecker([PerfilOperador.ADMIN])),
):
    operators = db.query(UsuarioSistema).all()
    return operators
