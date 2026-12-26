# ruff: noqa: E501
"""Replay and reconciliation for the three-step experiment creation workflow."""

import asyncio
import hashlib
import json
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.exceptions import ApplicationError
from app.db.models.experiment_workflow import ExperimentOperation, ExperimentWorkflow
from app.tenancy.access import TenantContext, tenant_scoped

OPERATION_DAYS = 90
WORKFLOW_DAYS = 365
STEPS = {"create", "activate", "run"}


async def authorize_workflow(access, session: Session, keyed: bool) -> TenantContext:
    """Avoid making a duplicate caller wait behind an uncommitted operation."""
    if keyed:
        await asyncio.to_thread(
            session.execute, text("SET LOCAL lock_timeout = '250ms'")
        )
    try:
        return await access()
    except OperationalError as exc:
        session.rollback()
        state = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)
        if keyed and state == "55P03":
            raise ApplicationError(
                "Operation is still in progress. Resolve it by workflow key before retrying.",
                code="operation_in_progress",
                status_code=409,
                headers={"Retry-After": "1"},
            ) from None
        raise


def _error(message: str, code: str, status: int = 409) -> ApplicationError:
    return ApplicationError(message, code=code, status_code=status)


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _payload_hash(step: str, target: UUID | None, payload: dict) -> str:
    normalized = dict(payload)
    if step == "create":
        normalized["provider_configuration_ids"] = sorted(
            str(x) for x in payload["provider_configuration_ids"]
        )
    encoded = json.dumps(
        {
            "step": step,
            "target": str(target) if target else None,
            "payload": normalized,
        },
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return _digest(encoded)


def _valid_new_id(workflow_id: UUID) -> bool:
    # UUIDv7 makes a deleted one-year tombstone distinguishable from a new workflow.
    if workflow_id.version != 7:
        return False
    issued = datetime.fromtimestamp((workflow_id.int >> 80) / 1000, timezone.utc)
    now = datetime.now(timezone.utc)
    return now - timedelta(days=WORKFLOW_DAYS) < issued <= now + timedelta(minutes=5)


def workflow(
    session: Session,
    context: TenantContext,
    user_id: UUID,
    workflow_id: UUID,
    *,
    create: bool = False,
) -> ExperimentWorkflow:
    row = session.scalar(
        tenant_scoped(
            select(ExperimentWorkflow)
            .where(ExperimentWorkflow.id == workflow_id)
            .with_for_update(),
            ExperimentWorkflow,
            context,
        )
    )
    if row is None:
        if not create or not _valid_new_id(workflow_id):
            raise _error(
                "Workflow is unknown or expired; resolve it before retrying.",
                "workflow_reconciliation_required",
            )
        row = ExperimentWorkflow(
            id=workflow_id,
            tenant_id=context.tenant_id,
            owner_id=user_id,
            expires_at=datetime.now(timezone.utc) + timedelta(days=WORKFLOW_DAYS),
        )
        session.add(row)
        session.flush()
    if row.owner_id != user_id:
        raise _error("Workflow is unavailable.", "workflow_not_found", 404)
    if row.expires_at <= datetime.now(timezone.utc):
        raise _error(
            "Workflow expired; resolve it before retrying.",
            "workflow_reconciliation_required",
        )
    return row


def prepare(
    session: Session,
    context: TenantContext,
    user_id: UUID,
    workflow_id: UUID,
    step: str,
    key: str,
    payload: dict,
    target: UUID | None = None,
) -> tuple[ExperimentWorkflow, dict | None]:
    if step not in STEPS or not 1 <= len(key) <= 200:
        raise _error("Invalid operation key.", "invalid_operation_key", 422)
    row = workflow(session, context, user_id, workflow_id, create=step == "create")
    key_hash, payload_hash = _digest(key), _payload_hash(step, target, payload)
    duplicate = session.scalar(
        tenant_scoped(
            select(ExperimentWorkflow.id).where(
                getattr(ExperimentWorkflow, f"{step}_key_hash") == key_hash,
                ExperimentWorkflow.id != workflow_id,
            ),
            ExperimentWorkflow,
            context,
        )
    )
    if duplicate is not None:
        raise _error(
            "Operation key belongs to another workflow.", "idempotency_conflict"
        )
    duplicate_failure = session.scalar(
        tenant_scoped(
            select(ExperimentWorkflow.id).where(
                ExperimentWorkflow.failed_attempts.has_key(f"{step}:{key_hash}"),  # noqa: W601
                ExperimentWorkflow.id != workflow_id,
            ),
            ExperimentWorkflow,
            context,
        )
    )
    if duplicate_failure is not None:
        raise _error(
            "Operation key belongs to another workflow.", "idempotency_conflict"
        )
    failed_hash = (row.failed_attempts or {}).get(f"{step}:{key_hash}")
    if failed_hash is not None:
        if failed_hash != payload_hash:
            raise _error(
                "Operation key was used with another payload.", "idempotency_conflict"
            )
        failed = session.scalar(
            tenant_scoped(
                select(ExperimentOperation).where(
                    ExperimentOperation.workflow_id == workflow_id,
                    ExperimentOperation.step == step,
                    ExperimentOperation.key_hash == key_hash,
                ),
                ExperimentOperation,
                context,
            )
        )
        if failed and failed.expires_at > datetime.now(timezone.utc):
            return row, {
                "status": failed.response_status,
                "body": failed.response_body,
                "failed": True,
            }
        raise _error(
            "Failed operation is too old to replay; use a new key after review.",
            "workflow_reconciliation_required",
        )
    old_key = getattr(row, f"{step}_key_hash")
    if old_key:
        if old_key != key_hash or getattr(row, f"{step}_payload_hash") != payload_hash:
            raise _error(
                "Operation key or payload conflicts with completed workflow step.",
                "idempotency_conflict",
            )
        operation = session.scalar(
            tenant_scoped(
                select(ExperimentOperation).where(
                    ExperimentOperation.workflow_id == workflow_id,
                    ExperimentOperation.step == step,
                    ExperimentOperation.key_hash == key_hash,
                ),
                ExperimentOperation,
                context,
            )
        )
        if operation and operation.expires_at > datetime.now(timezone.utc):
            return row, {
                "status": operation.response_status,
                "body": operation.response_body,
                "replayed": True,
            }
        # The full response expired. The workflow tombstone still identifies the resource.
        return row, {
            "status": {"create": 201, "activate": 200, "run": 202}[step],
            "resource_id": str(row.run_id if step == "run" else row.experiment_id),
            "replayed": True,
            "reconciled": True,
        }
    if step != "create" and row.experiment_id != target:
        raise _error(
            "Workflow experiment does not match target.", "workflow_target_conflict"
        )
    if step == "run" and row.activate_key_hash is None:
        raise _error(
            "Activate the experiment before running it.", "workflow_step_conflict"
        )
    if step == "activate" and row.create_key_hash is None:
        raise _error(
            "Create the experiment before activation.", "workflow_step_conflict"
        )
    return row, None


def record_failure(
    session: Session,
    context: TenantContext,
    user_id: UUID,
    workflow_id: UUID,
    step: str,
    key: str,
    payload: dict,
    target: UUID | None,
    error: ApplicationError,
) -> None:
    """Bind a deterministic failed attempt after its business transaction rolls back."""
    session.rollback()
    row = workflow(session, context, user_id, workflow_id, create=step == "create")
    key_hash = _digest(key)
    payload_hash = _payload_hash(step, target, payload)
    attempts = dict(row.failed_attempts or {})
    attempts[f"{step}:{key_hash}"] = payload_hash
    row.failed_attempts = attempts
    operation_expiry = datetime.now(timezone.utc) + timedelta(days=OPERATION_DAYS)
    if row.expires_at < operation_expiry:
        row.expires_at = operation_expiry
    session.add(
        ExperimentOperation(
            tenant_id=row.tenant_id,
            workflow_id=row.id,
            step=step,
            key_hash=key_hash,
            payload_hash=payload_hash,
            resource_id=target,
            response_status=error.status_code,
            response_body={"error": {"code": error.code, "message": error.message}},
            expires_at=operation_expiry,
        )
    )
    session.commit()


def record(
    session: Session,
    row: ExperimentWorkflow,
    step: str,
    key: str,
    payload: dict,
    target: UUID | None,
    resource_id: UUID,
    response_status: int,
    response_body: dict,
) -> None:
    operation_expiry = datetime.now(timezone.utc) + timedelta(days=OPERATION_DAYS)
    if row.expires_at < operation_expiry:
        row.expires_at = operation_expiry
    setattr(row, f"{step}_key_hash", _digest(key))
    setattr(row, f"{step}_payload_hash", _payload_hash(step, target, payload))
    if step == "create":
        row.experiment_id = resource_id
    if step == "run":
        row.run_id = resource_id
    session.add(
        ExperimentOperation(
            tenant_id=row.tenant_id,
            workflow_id=row.id,
            step=step,
            key_hash=_digest(key),
            payload_hash=_payload_hash(step, target, payload),
            resource_id=resource_id,
            response_status=response_status,
            response_body=response_body,
            expires_at=operation_expiry,
        )
    )


def operation_status(
    session: Session,
    context: TenantContext,
    user_id: UUID,
    workflow_id: UUID,
    step: str,
    key: str,
) -> dict:
    if step not in STEPS or not key:
        raise _error("Invalid operation lookup.", "invalid_operation_key", 422)
    existing = session.scalar(
        tenant_scoped(
            select(ExperimentWorkflow).where(ExperimentWorkflow.id == workflow_id),
            ExperimentWorkflow,
            context,
        )
    )
    if existing is None and _valid_new_id(workflow_id):
        return {
            "status": "outcome_unknown",
            "workflow_id": str(workflow_id),
            "step": step,
        }
    row = workflow(session, context, user_id, workflow_id)
    failed_hash = (row.failed_attempts or {}).get(f"{step}:{_digest(key)}")
    if failed_hash is not None:
        return {
            "status": "failed",
            "workflow_id": str(workflow_id),
            "step": step,
            "experiment_id": str(row.experiment_id) if row.experiment_id else None,
        }
    stored = getattr(row, f"{step}_key_hash")
    if stored is None:
        return {"status": "not_started", "workflow_id": str(workflow_id), "step": step}
    if stored != _digest(key):
        raise _error(
            "Operation key does not match workflow step.", "idempotency_conflict"
        )
    resource = row.run_id if step == "run" else row.experiment_id
    return {
        "status": "completed",
        "workflow_id": str(workflow_id),
        "step": step,
        "experiment_id": str(row.experiment_id),
        "resource_id": str(resource),
        "reconciled": True,
    }
