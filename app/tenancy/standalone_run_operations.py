"""Standalone run replay and reconciliation on the canonical run route."""

import hashlib
import json
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.exceptions import ApplicationError
from app.db.models import StandaloneRunOperation
from app.tenancy.access import TenantContext, tenant_scoped
from app.tenancy.experiment_workflows import _valid_new_id


def payload_hash(experiment_id: UUID, payload: dict | None = None) -> str:
    encoded = json.dumps(
        {"experiment_id": str(experiment_id), "payload": payload or {}},
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(encoded.encode()).hexdigest()


def find(
    session: Session,
    context: TenantContext,
    user_id: UUID,
    experiment_id: UUID,
    key: UUID,
    payload: dict | None = None,
) -> StandaloneRunOperation | None:
    row = session.scalar(
        tenant_scoped(
            select(StandaloneRunOperation)
            .where(StandaloneRunOperation.id == key)
            .with_for_update(),
            StandaloneRunOperation,
            context,
        )
    )
    if row is None:
        if not _valid_new_id(key):
            raise ApplicationError(
                "Operation cannot be reconciled automatically.",
                code="operation_reconciliation_required",
                status_code=409,
            )
        return None
    if (
        row.owner_id != user_id
        or row.experiment_id != experiment_id
        or row.payload_hash != payload_hash(experiment_id, payload)
    ):
        raise ApplicationError(
            "Operation key conflicts with this launch.",
            code="idempotency_conflict",
            status_code=409,
        )
    if row.expires_at <= datetime.now(timezone.utc):
        raise ApplicationError(
            "Operation cannot be reconciled automatically.",
            code="operation_reconciliation_required",
            status_code=409,
        )
    return row


def record(
    session: Session,
    context: TenantContext,
    user_id: UUID,
    experiment_id: UUID,
    key: UUID,
    run_id: UUID,
    body: dict,
) -> None:
    now = datetime.now(timezone.utc)
    session.add(
        StandaloneRunOperation(
            id=key,
            tenant_id=context.tenant_id,
            owner_id=user_id,
            experiment_id=experiment_id,
            run_id=run_id,
            payload_hash=payload_hash(experiment_id),
            response_body=body,
            response_expires_at=now + timedelta(days=90),
            expires_at=now + timedelta(days=365),
        )
    )
