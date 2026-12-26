# ruff: noqa: E501
"""Experiment workflow operation identity and replay storage.

Revision ID: 20261226_0020
Revises: 20261226_0019
"""

import sqlalchemy as sa

from alembic import op

revision = "20261226_0020"
down_revision = "20261226_0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "experiment_workflows",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("owner_id", sa.UUID(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("create_key_hash", sa.String(64)),
        sa.Column("create_payload_hash", sa.String(64)),
        sa.Column("activate_key_hash", sa.String(64)),
        sa.Column("activate_payload_hash", sa.String(64)),
        sa.Column("run_key_hash", sa.String(64)),
        sa.Column("run_payload_hash", sa.String(64)),
        sa.Column("experiment_id", sa.UUID()),
        sa.Column("run_id", sa.UUID()),
        sa.Column(
            "failed_attempts",
            sa.dialects.postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.UniqueConstraint(
            "tenant_id", "id", name="uq_experiment_workflows_tenant_id"
        ),
        sa.UniqueConstraint(
            "tenant_id", "create_key_hash", name="uq_experiment_workflow_create_key"
        ),
        sa.UniqueConstraint(
            "tenant_id", "activate_key_hash", name="uq_experiment_workflow_activate_key"
        ),
        sa.UniqueConstraint(
            "tenant_id", "run_key_hash", name="uq_experiment_workflow_run_key"
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"], ["evalforge.tenants.id"], ondelete="CASCADE"
        ),
        schema="evalforge",
    )
    op.create_table(
        "experiment_operations",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("workflow_id", sa.UUID(), nullable=False),
        sa.Column("step", sa.String(16), nullable=False),
        sa.Column("key_hash", sa.String(64), nullable=False),
        sa.Column("payload_hash", sa.String(64), nullable=False),
        sa.Column("resource_id", sa.UUID()),
        sa.Column("response_status", sa.Integer(), nullable=False),
        sa.Column("response_body", sa.dialects.postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["tenant_id", "workflow_id"],
            [
                "evalforge.experiment_workflows.tenant_id",
                "evalforge.experiment_workflows.id",
            ],
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint(
            "tenant_id",
            "workflow_id",
            "step",
            "key_hash",
            name="uq_experiment_operation_attempt",
        ),
        schema="evalforge",
    )
    tenant = "NULLIF(current_setting('evalforge.tenant_id', true), '')::uuid"
    user = "NULLIF(current_setting('evalforge.user_id', true), '')::uuid"
    manager = f"EXISTS (SELECT 1 FROM evalforge.memberships m JOIN evalforge.roles r ON r.id=m.role_id WHERE m.tenant_id={tenant} AND m.user_id={user} AND m.status='active' AND r.name IN ('owner','admin'))"
    for table in ("experiment_workflows", "experiment_operations"):
        op.execute(f"ALTER TABLE evalforge.{table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE evalforge.{table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY manager_access ON evalforge.{table} FOR ALL TO evalforge_app USING (tenant_id={tenant} AND {manager}) WITH CHECK (tenant_id={tenant} AND {manager})"
        )
        op.execute(
            f"GRANT SELECT, INSERT, UPDATE, DELETE ON evalforge.{table} TO evalforge_app"
        )


def downgrade() -> None:
    op.drop_table("experiment_operations", schema="evalforge")
    op.drop_table("experiment_workflows", schema="evalforge")
