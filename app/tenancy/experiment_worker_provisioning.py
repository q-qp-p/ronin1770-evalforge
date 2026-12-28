"""Provision a tenant's inactive experiment worker in the caller's transaction."""

import logging
import secrets
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.exceptions import ApplicationError
from app.core.security import hash_password

LOGGER = logging.getLogger(__name__)


def provision_experiment_worker(session: Session, tenant_id: UUID) -> None:
    """Create or validate the worker identity and viewer membership; never commit."""
    try:
        password_hash = hash_password(secrets.token_urlsafe(48))
        session.execute(
            text("SELECT evalforge.provision_experiment_worker(:tenant_id, :password_hash)"),
            {"tenant_id": tenant_id, "password_hash": password_hash},
        )
    except Exception as exc:
        LOGGER.error(
            "event=experiment_worker_provision_failed tenant=%s error_type=%s",
            tenant_id,
            type(exc).__name__,
        )
        raise


def provision_for_onboarding(session: Session, tenant_id: UUID) -> None:
    """Expose a safe, actionable onboarding error while preserving rollback."""
    try:
        provision_experiment_worker(session, tenant_id)
    except Exception as exc:
        raise ApplicationError(
            "Worker provisioning failed; tenant creation was rolled back. Contact an operator.",
            code="worker_provisioning_failed",
            status_code=503,
        ) from exc
