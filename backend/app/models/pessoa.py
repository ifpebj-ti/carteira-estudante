from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Index,
    Integer,
    String,
)
from sqlalchemy import Enum as SQLEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.models.enums import ModalidadeEnsino, TipoVinculo

VALID_ENROLLMENT_STATUSES: tuple[str, ...] = (
    "Ativo",
    "Suspenso",
    "Cancelado",
    "Trancado",
    "Inativo",
    "Expulso",
    "Formado",
)


class Pessoa(Base):
    __tablename__ = "pessoas"

    id = Column(Integer, primary_key=True, index=True)
    nome = Column(String, nullable=False)
    cpf = Column(String(11), unique=True, index=True, nullable=False)
    matricula = Column(String, unique=True, index=True, nullable=False)
    tipo_vinculo = Column(SQLEnum(TipoVinculo, native_enum=False), nullable=False)
    modalidade = Column(SQLEnum(ModalidadeEnsino, native_enum=False), nullable=True)
    curso = Column(String(150), nullable=True)
    data_nascimento = Column(Date, nullable=True)
    status_matricula = Column(String(50), nullable=True, default="Ativo")
    is_interno = Column(Boolean, default=False)

    # Optional fields from existing Pessoa model to keep the app working
    email = Column(String, nullable=True)
    senha_hash = Column(String, nullable=True)
    foto_url = Column(String, nullable=True)
    qr_code_hash = Column(String, unique=True, index=True, nullable=True)
    status = Column(Boolean, default=True)  # Flag rápido de ativo/inativo
    card_version: Mapped[int] = mapped_column(
        Integer, default=1, server_default="1", nullable=False
    )
    token_version: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )

    created_at = Column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True)

    movimentacoes = relationship("Movimentacao", back_populates="pessoa")

    __table_args__ = (
        CheckConstraint(
            "status_matricula IS NULL OR status_matricula IN ("
            "'Ativo', 'Suspenso', 'Cancelado', 'Trancado', "
            "'Inativo', 'Expulso', 'Formado'"
            ")",
            name="ck_pessoas_status_matricula_valid",
        ),
        Index("uq_pessoas_lower_email", func.lower(email), unique=True),
    )
