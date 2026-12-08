"""feat: add card_version to pessoas and used_qr_tokens table

Revision ID: c3a8e5d2f104
Revises: 9c4e7f2a8b10
Create Date: 2026-12-07 21:00:00.000000

"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3a8e5d2f104"
down_revision: Union[str, Sequence[str], None] = "9c4e7f2a8b10"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add pessoas.card_version and create used_qr_tokens anti-replay table."""
    op.add_column(
        "pessoas",
        sa.Column("card_version", sa.Integer(), nullable=False, server_default="1"),
    )
    op.create_table(
        "used_qr_tokens",
        sa.Column("jti", sa.String(length=64), nullable=False),
        sa.Column("pessoa_id", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "used_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("jti"),
    )
    op.create_index(
        op.f("ix_used_qr_tokens_expires_at"),
        "used_qr_tokens",
        ["expires_at"],
        unique=False,
    )
    op.create_index(
        op.f("ix_used_qr_tokens_pessoa_id"),
        "used_qr_tokens",
        ["pessoa_id"],
        unique=False,
    )


def downgrade() -> None:
    """Drop used_qr_tokens table and remove pessoas.card_version."""
    op.drop_index(op.f("ix_used_qr_tokens_pessoa_id"), table_name="used_qr_tokens")
    op.drop_index(op.f("ix_used_qr_tokens_expires_at"), table_name="used_qr_tokens")
    op.drop_table("used_qr_tokens")
    op.drop_column("pessoas", "card_version")
