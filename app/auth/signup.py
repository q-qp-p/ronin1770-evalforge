"""Atomic public workspace provisioning."""

import logging
import re
import secrets
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import record_event
from app.auth.service import EmailAlreadyRegistered, normalize_email
from app.core.security import hash_password
from app.db.models import Membership, Role, Tenant, User
from app.db.tenant_context import set_identity, set_tenant
from app.tenancy.environment_provider_provisioning import (
    provision_eligible_tenant,
    record_provisioning_failure,
)
from app.tenancy.experiment_worker_provisioning import provision_for_onboarding

LOGGER = logging.getLogger(__name__)


def _slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:75].strip("-")
    return base or "workspace"


def signup(
    session: Session, *, name: str, email: str, password: str, workspace_name: str
) -> tuple[User, Tenant]:
    user = User(
        email=normalize_email(email),
        display_name=name,
        password_hash=hash_password(password),
        is_active=True,
    )
    try:
        session.add(user)
        session.flush()
        set_identity(session, user.id)
        owner_id = session.scalars(select(Role.id).where(Role.name == "owner")).one()
        # Random suffixes reduce collisions; the database constraint is authoritative.
        for _ in range(5):
            slug = f"{_slug(workspace_name)}-{secrets.token_hex(6)}"
            tenant = Tenant(id=uuid4(), name=workspace_name, slug=slug)
            try:
                with session.begin_nested():
                    set_tenant(session, tenant.id)
                    session.add(tenant)
                    session.flush()
                    session.add(
                        Membership(
                            user_id=user.id, tenant_id=tenant.id, role_id=owner_id
                        )
                    )
                    session.flush()
                break
            except IntegrityError as exc:
                diagnostic = getattr(exc.orig, "diag", None)
                if getattr(diagnostic, "constraint_name", None) != "uq_tenants_slug":
                    raise
                session.info.pop("rls_tenant_id", None)
        else:
            raise RuntimeError("Could not allocate workspace slug")
        provision_for_onboarding(session, tenant.id)
        record_event(
            session,
            action="auth.signup",
            resource_type="tenant",
            resource_id=tenant.id,
            tenant_id=tenant.id,
            user_id=user.id,
            status="success",
        )
        session.commit()
        LOGGER.info("event=experiment_worker_provisioned tenant=%s", tenant.id)
    except IntegrityError as exc:
        session.rollback()
        diagnostic = getattr(exc.orig, "diag", None)
        if getattr(diagnostic, "constraint_name", None) == "uq_users_email_lower":
            raise EmailAlreadyRegistered from exc
        raise
    except Exception:
        session.rollback()
        raise
    if tenant.environment_providers_enabled:
        try:
            provision_eligible_tenant(tenant.id)
        except Exception:
            LOGGER.error(
                "Environment provider onboarding failed for tenant %s", tenant.id
            )
            record_provisioning_failure(tenant.id)
    return user, tenant
