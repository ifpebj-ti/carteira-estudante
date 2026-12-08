import re
from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, field_validator

from app.models.enums import ModalidadeEnsino, TipoVinculo
from app.models.pessoa import VALID_ENROLLMENT_STATUSES
from app.schemas.movimentacao import (
    MovimentacaoResponse,
    PessoaMovimentacaoResponse,
)


def _validate_cpf_value(v: str) -> str:
    # a) Remove qualquer pontuação (pontos e traços), deixando apenas números
    clean_cpf = re.sub(r"\D", "", v)

    # b) Verifica se tem exatamente 11 dígitos
    if len(clean_cpf) != 11:
        raise ValueError("O CPF deve conter exatamente 11 dígitos.")

    # c) Rejeita CPFs com todos os números iguais (ex: 111.111.111-11)
    if clean_cpf == clean_cpf[0] * 11:
        raise ValueError("CPF inválido: todos os dígitos são iguais.")

    # d) Calcula e valida matematicamente o primeiro e o segundo dígito verificador
    first_remainder = sum(int(clean_cpf[i]) * (10 - i) for i in range(9)) % 11
    first_digit = 0 if first_remainder < 2 else 11 - first_remainder
    if int(clean_cpf[9]) != first_digit:
        raise ValueError("CPF inválido: primeiro dígito verificador incorreto.")

    second_remainder = sum(int(clean_cpf[i]) * (11 - i) for i in range(10)) % 11
    second_digit = 0 if second_remainder < 2 else 11 - second_remainder
    if int(clean_cpf[10]) != second_digit:
        raise ValueError("CPF inválido: segundo dígito verificador incorreto.")

    # e) Retorna o CPF limpo (apenas números) em caso de sucesso
    return clean_cpf


def _normalize_email(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    normalized = value.strip().lower()
    return normalized or None


def _validate_enrollment_status(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    normalized = value.strip()
    if not normalized:
        return None
    if normalized not in VALID_ENROLLMENT_STATUSES:
        allowed = ", ".join(VALID_ENROLLMENT_STATUSES)
        raise ValueError(f"Invalid status_matricula. Allowed values: {allowed}.")
    return normalized


class PessoaBase(BaseModel):
    matricula: str
    nome: str
    cpf: str
    tipo_vinculo: TipoVinculo = TipoVinculo.ALUNO
    modalidade: Optional[ModalidadeEnsino] = None
    curso: Optional[str] = None
    data_nascimento: Optional[date] = None
    status_matricula: Optional[str] = "Ativo"
    is_interno: bool = False
    email: Optional[str] = None
    foto_url: Optional[str] = None
    status: bool = True

    @field_validator("cpf")
    @classmethod
    def validate_cpf(cls, v: str) -> str:
        return _validate_cpf_value(v)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_email(v)

    @field_validator("status_matricula")
    @classmethod
    def validate_status_matricula(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enrollment_status(v)


class PessoaCreate(PessoaBase):
    senha: Optional[str] = None
    qr_code_hash: Optional[str] = None


class PessoaUpdate(BaseModel):
    nome: Optional[str] = None
    cpf: Optional[str] = None
    tipo_vinculo: Optional[TipoVinculo] = None
    modalidade: Optional[ModalidadeEnsino] = None
    curso: Optional[str] = None
    data_nascimento: Optional[date] = None
    status_matricula: Optional[str] = None
    is_interno: Optional[bool] = None
    email: Optional[str] = None
    foto_url: Optional[str] = None
    status: Optional[bool] = None

    @field_validator("cpf")
    @classmethod
    def validate_optional_cpf(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _validate_cpf_value(v)

    @field_validator("email")
    @classmethod
    def normalize_optional_email(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_email(v)

    @field_validator("status_matricula")
    @classmethod
    def validate_optional_status_matricula(cls, v: Optional[str]) -> Optional[str]:
        return _validate_enrollment_status(v)

    @field_validator(
        "email",
        "curso",
        "foto_url",
        "status_matricula",
        "modalidade",
        "data_nascimento",
        mode="before",
    )
    @classmethod
    def empty_str_to_none(cls, v: object) -> object:
        if isinstance(v, str) and not v.strip():
            return None
        return v


class PessoaResponse(PessoaBase):
    id: int
    qr_code_hash: Optional[str] = None
    card_version: int = 1
    created_at: datetime
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class PessoaDetailResponse(PessoaResponse):
    movimentacoes: List[MovimentacaoResponse | PessoaMovimentacaoResponse] = []


class PessoaMeResponse(PessoaResponse):
    movimentacoes: List[PessoaMovimentacaoResponse] = []
    qr_token: str
    qr_expires_in: int


class PrintedQrCardResponse(BaseModel):
    matricula: str
    card_version: int
    qr_token: str
    qr_type: str = "printed"
