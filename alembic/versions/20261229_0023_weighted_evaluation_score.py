"""Store authoritative weighted evaluation totals without changing historical rows.

Revision ID: 20261229_0023
Revises: 20261228_0022
"""

from alembic import op
import sqlalchemy as sa

revision = "20261229_0023"
down_revision = "20261228_0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("evaluation_submissions", sa.Column("weighted_total", sa.Numeric(5, 2), nullable=True), schema="evalforge")
    op.add_column("evaluation_submissions", sa.Column("weighted_total_reason", sa.String(64), nullable=True), schema="evalforge")


def downgrade() -> None:
    op.drop_column("evaluation_submissions", "weighted_total_reason", schema="evalforge")
    op.drop_column("evaluation_submissions", "weighted_total", schema="evalforge")
