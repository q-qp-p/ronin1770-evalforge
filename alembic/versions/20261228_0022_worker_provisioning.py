"""Atomic, scoped experiment worker provisioning.

Revision ID: 20261228_0022
Revises: 20261228_0021
"""

from alembic import op

revision = "20261228_0022"
down_revision = "20261228_0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # FORCE RLS also applies to the function owner. Permit the owner to read
    # only the calling API user's own membership for authorization.
    op.execute("""
        CREATE POLICY worker_provision_owner_check ON evalforge.memberships
        FOR SELECT TO evalforge_owner
        USING (tenant_id = NULLIF(current_setting('evalforge.tenant_id', true), '')::uuid
               AND user_id = NULLIF(current_setting('evalforge.user_id', true), '')::uuid)
    """)
    op.execute("""
        CREATE FUNCTION evalforge.provision_experiment_worker(p_tenant uuid, p_hash text)
        RETURNS void LANGUAGE plpgsql SECURITY DEFINER
        SET search_path = pg_catalog, evalforge AS $function$
        DECLARE
            worker_email text;
            worker_user evalforge.users%ROWTYPE;
            worker_membership evalforge.memberships%ROWTYPE;
            viewer_id uuid;
        BEGIN
            IF p_tenant IS NULL OR p_hash IS NULL OR length(p_hash) = 0 OR length(p_hash) > 255 THEN
                RAISE EXCEPTION 'Invalid worker provisioning input' USING ERRCODE = '22023';
            END IF;
            IF session_user = 'evalforge_app' THEN
                IF p_tenant IS DISTINCT FROM NULLIF(current_setting('evalforge.tenant_id', true), '')::uuid
                   OR NOT EXISTS (
                       SELECT 1 FROM evalforge.memberships m
                       JOIN evalforge.roles r ON r.id = m.role_id
                       WHERE m.tenant_id = p_tenant
                         AND m.user_id = NULLIF(current_setting('evalforge.user_id', true), '')::uuid
                         AND m.status = 'active' AND r.name = 'owner'
                   ) THEN
                    RAISE EXCEPTION 'Worker provisioning is not authorized for this tenant' USING ERRCODE = '42501';
                END IF;
            ELSIF session_user <> 'evalforge_migrator' THEN
                RAISE EXCEPTION 'Worker provisioning caller is not authorized' USING ERRCODE = '42501';
            END IF;

            SELECT id INTO viewer_id FROM evalforge.roles WHERE name = 'viewer';
            IF viewer_id IS NULL THEN
                RAISE EXCEPTION 'Worker viewer role is missing' USING ERRCODE = '23514';
            END IF;
            worker_email := 'evalforge-worker+' || p_tenant::text || '@internal.invalid';
            INSERT INTO evalforge.users (email, display_name, password_hash, is_active)
            VALUES (worker_email, 'Experiment worker', p_hash, false)
            ON CONFLICT DO NOTHING;
            SELECT * INTO worker_user FROM evalforge.users
            WHERE lower(email) = lower(worker_email) FOR UPDATE;
            IF worker_user.id IS NULL OR worker_user.email <> worker_email
               OR worker_user.is_active IS DISTINCT FROM false
               OR worker_user.display_name IS DISTINCT FROM 'Experiment worker' THEN
                RAISE EXCEPTION 'Worker service identity conflicts with existing account' USING ERRCODE = '23514';
            END IF;

            INSERT INTO evalforge.memberships (tenant_id, user_id, role_id, status)
            VALUES (p_tenant, worker_user.id, viewer_id, 'active')
            ON CONFLICT (user_id, tenant_id) DO NOTHING;
            SELECT * INTO worker_membership FROM evalforge.memberships
            WHERE tenant_id = p_tenant AND user_id = worker_user.id FOR UPDATE;
            IF worker_membership.id IS NULL OR worker_membership.role_id <> viewer_id
               OR worker_membership.status <> 'active' THEN
                RAISE EXCEPTION 'Worker service membership conflicts with existing membership' USING ERRCODE = '23514';
            END IF;
        END
        $function$
    """)
    op.execute("REVOKE ALL ON FUNCTION evalforge.provision_experiment_worker(uuid, text) FROM PUBLIC")
    op.execute("GRANT EXECUTE ON FUNCTION evalforge.provision_experiment_worker(uuid, text) TO evalforge_app")


def downgrade() -> None:
    op.execute("DROP FUNCTION evalforge.provision_experiment_worker(uuid, text)")
    op.execute("DROP POLICY worker_provision_owner_check ON evalforge.memberships")
