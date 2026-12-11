import re
from typing import Optional

from pydantic import BaseModel, Field, field_validator, model_validator

MAX_BCRYPT_PASSWORD_BYTES = 72
_UPPERCASE_RE = re.compile(r"[A-Z]")
_LOWERCASE_RE = re.compile(r"[a-z]")
_DIGIT_RE = re.compile(r"\d")
_SPECIAL_CHAR_RE = re.compile(r"[^A-Za-z0-9]")


def _validate_strong_password(value: str) -> str:
    """Enforce password complexity and bcrypt UTF-8 byte bounds."""
    if len(value) < 8:
        raise ValueError("A senha deve conter pelo menos 8 caracteres.")
    if len(value.encode("utf-8")) > MAX_BCRYPT_PASSWORD_BYTES:
        raise ValueError("A senha não pode exceder 72 bytes.")
    if (
        not _UPPERCASE_RE.search(value)
        or not _LOWERCASE_RE.search(value)
        or not _DIGIT_RE.search(value)
        or not _SPECIAL_CHAR_RE.search(value)
    ):
        raise ValueError(
            "A senha deve incluir letra maiúscula, minúscula, número "
            "e caractere especial."
        )
    return value


def _require_non_blank(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("Campo obrigatório não pode ficar em branco.")
    return stripped


class LoginRequest(BaseModel):
    login: str
    senha: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str
    account_type: Optional[str] = None
    role: Optional[str] = None


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, value: str) -> str:
        return _validate_strong_password(value)

    @model_validator(mode="after")
    def ensure_different_password(self) -> "ChangePasswordRequest":
        if self.new_password == self.current_password:
            raise ValueError("A nova senha deve ser diferente da senha atual.")
        return self


class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(..., min_length=1)

    @field_validator("identifier")
    @classmethod
    def normalize_identifier(cls, value: str) -> str:
        return _require_non_blank(value)


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=1)
    new_password: str

    @field_validator("token")
    @classmethod
    def normalize_token(cls, value: str) -> str:
        return _require_non_blank(value)

    @field_validator("new_password")
    @classmethod
    def validate_new_password(cls, value: str) -> str:
        return _validate_strong_password(value)


class MessageResponse(BaseModel):
    message: str
