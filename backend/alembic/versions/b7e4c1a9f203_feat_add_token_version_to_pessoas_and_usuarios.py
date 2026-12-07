"""feat: add token_version column to pessoas and usuarios_sistema

Revision ID: b7e4c1a9f203
Revises: 9c4e7f2a8b10
Create Date: 2026-12-07 20:40:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7e4c1a9f203"
down_revision: Union[str, Sequence[str], None] = "9c4e7f2a8b10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add server-side token_version counter to pessoas and usuarios_sistema."""
    op.add_column(
        "pessoas",
        sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "usuarios_sistema",
        sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
    )


def downgrade() -> None:
    """Drop token_version column from usuarios_sistema and pessoas."""
    op.drop_column("usuarios_sistema", "token_version")
    op.drop_column("pessoas", "token_version")
