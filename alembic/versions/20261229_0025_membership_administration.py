"""Membership revisions and invitation credentials."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from alembic import op

revision = "20261229_0025"
down_revision = "20261229_0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("memberships", sa.Column("revision", sa.Integer(), nullable=False, server_default="1"), schema="evalforge")
    op.create_check_constraint("ck_memberships_revision_positive", "memberships", "revision >= 1", schema="evalforge")
    op.create_table(
        "membership_invitations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), sa.ForeignKey("evalforge.tenants.id", ondelete="CASCADE"), nullable=False),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("role", sa.String(50), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("status IN ('pending', 'failed', 'accepted')", name="ck_membership_invitations_status"),
        sa.CheckConstraint("role IN ('owner', 'admin', 'evaluator', 'viewer')", name="ck_membership_invitations_role"),
        schema="evalforge",
    )
    op.create_index("ix_membership_invitations_tenant_email", "membership_invitations", ["tenant_id", "email"], schema="evalforge")
    op.create_index("uq_membership_invitations_pending", "membership_invitations", ["tenant_id", "email"], unique=True, postgresql_where=sa.text("status = 'pending'"), schema="evalforge")
    op.execute("GRANT SELECT, INSERT, UPDATE ON evalforge.membership_invitations TO evalforge_app")
    op.execute("ALTER TABLE evalforge.membership_invitations ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE evalforge.membership_invitations FORCE ROW LEVEL SECURITY")
    op.execute("CREATE POLICY invitation_tenant ON evalforge.membership_invitations TO evalforge_app USING (tenant_id = nullif(current_setting('evalforge.tenant_id', true), '')::uuid AND nullif(current_setting('evalforge.user_id', true), '') IS NOT NULL) WITH CHECK (tenant_id = nullif(current_setting('evalforge.tenant_id', true), '')::uuid AND nullif(current_setting('evalforge.user_id', true), '') IS NOT NULL)")


def downgrade() -> None:
    op.drop_table("membership_invitations", schema="evalforge")
    op.drop_constraint("ck_memberships_revision_positive", "memberships", schema="evalforge")
    op.drop_column("memberships", "revision", schema="evalforge")
