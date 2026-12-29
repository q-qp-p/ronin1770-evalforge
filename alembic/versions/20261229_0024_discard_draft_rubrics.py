"""Allow tenant rubric managers to discard never-published draft rubrics.

Revision ID: 20261229_0024
Revises: 20261229_0023
"""

from alembic import op

revision = "20261229_0024"
down_revision = "20261229_0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("GRANT DELETE ON evalforge.rubrics TO evalforge_app")


def downgrade() -> None:
    op.execute("REVOKE DELETE ON evalforge.rubrics FROM evalforge_app")
