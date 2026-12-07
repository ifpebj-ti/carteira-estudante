"""feat: add status_matricula check constraint and lower(email) unique index

Revision ID: 9c4e7f2a8b10
Revises: 5eb8a2e27a6d
Create Date: 2026-12-07 15:45:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "9c4e7f2a8b10"
down_revision: Union[str, Sequence[str], None] = "5eb8a2e27a6d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Normalize existing data and apply status_matricula/email constraints."""
    op.execute("DROP INDEX IF EXISTS ix_pessoas_email")
    op.execute("ALTER TABLE pessoas DROP CONSTRAINT IF EXISTS pessoas_email_key")

    op.execute(
        "UPDATE pessoas SET email = NULL WHERE email IS NOT NULL AND btrim(email) = ''"
    )
    op.execute(
        "UPDATE pessoas SET email = lower(btrim(email)) "
        "WHERE email IS NOT NULL AND email <> lower(btrim(email))"
    )

    op.execute(
        "UPDATE pessoas SET status_matricula = btrim(status_matricula) "
        "WHERE status_matricula IS NOT NULL "
        "AND status_matricula <> btrim(status_matricula)"
    )
    op.execute(
        "UPDATE pessoas SET status_matricula = NULL "
        "WHERE status_matricula IS NOT NULL "
        "AND status_matricula NOT IN ("
        "'Ativo', 'Suspenso', 'Cancelado', 'Trancado', "
        "'Inativo', 'Expulso', 'Formado'"
        ")"
    )

    op.create_index(
        "uq_pessoas_lower_email",
        "pessoas",
        [sa.text("lower(email)")],
        unique=True,
    )
    op.create_check_constraint(
        "ck_pessoas_status_matricula_valid",
        "pessoas",
        "status_matricula IS NULL OR status_matricula IN ("
        "'Ativo', 'Suspenso', 'Cancelado', 'Trancado', "
        "'Inativo', 'Expulso', 'Formado'"
        ")",
    )


def downgrade() -> None:
    """Revert status_matricula check constraint and lower(email) unique index."""
    op.drop_constraint(
        "ck_pessoas_status_matricula_valid",
        "pessoas",
        type_="check",
    )
    op.drop_index("uq_pessoas_lower_email", table_name="pessoas")
    op.create_index(op.f("ix_pessoas_email"), "pessoas", ["email"], unique=True)
