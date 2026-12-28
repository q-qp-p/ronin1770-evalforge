"""Standalone run identity and durable reconciliation.

Revision ID: 20261228_0021
Revises: 20261226_0020
"""

import sqlalchemy as sa

from alembic import op

revision = "20261228_0021"
down_revision = "20261226_0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "standalone_run_operations",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("tenant_id", sa.UUID(), primary_key=True),
        sa.Column("owner_id", sa.UUID(), nullable=False),
        sa.Column("experiment_id", sa.UUID(), nullable=False),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("payload_hash", sa.String(64), nullable=False),
        sa.Column("response_body", sa.dialects.postgresql.JSONB()),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("response_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["evalforge.tenants.id"], ondelete="CASCADE"
        ),
        schema="evalforge",
    )
    tenant = "NULLIF(current_setting('evalforge.tenant_id', true), '')::uuid"
    user = "NULLIF(current_setting('evalforge.user_id', true), '')::uuid"
    manager = (
        "EXISTS (SELECT 1 FROM evalforge.memberships m "
        "JOIN evalforge.roles r ON r.id=m.role_id "
        f"WHERE m.tenant_id={tenant} AND m.user_id={user} "
        "AND m.status='active' AND r.name IN ('owner','admin'))"
    )
    op.execute(
        "ALTER TABLE evalforge.standalone_run_operations ENABLE ROW LEVEL SECURITY"
    )
    op.execute(
        "ALTER TABLE evalforge.standalone_run_operations FORCE ROW LEVEL SECURITY"
    )
    op.execute(
        "CREATE POLICY manager_access ON evalforge.standalone_run_operations "
        f"FOR ALL TO evalforge_app USING (tenant_id={tenant} AND {manager}) "
        f"WITH CHECK (tenant_id={tenant} AND {manager})"
    )
    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON "
        "evalforge.standalone_run_operations TO evalforge_app"
    )


def downgrade() -> None:
    op.drop_table("standalone_run_operations", schema="evalforge")
