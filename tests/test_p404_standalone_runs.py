"""Standalone run operation replay on migrated PostgreSQL."""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from sqlalchemy import select

from app.db.models import ExperimentRun, StandaloneRunOperation
from app.db.tenant_context import set_identity, set_tenant
from tests.test_p320_run_guards import setup
from tests.test_tenant_api import tenant_db as run_db_fixture  # noqa: F401


def uuid7_now() -> UUID:
    return UUID(
        int=(int(datetime.now(timezone.utc).timestamp() * 1000) << 80)
        | (7 << 76)
        | (2 << 62)
        | (uuid4().int & ((1 << 62) - 1))
    )


def test_standalone_replay_and_reconciliation(client, run_db_fixture):  # noqa: F811
    _, sessions, prefix, user = run_db_fixture
    tenant, owner_id, owner, viewer, outsider, experiment = setup(
        client, sessions, prefix, user
    )
    path = experiment("Standalone")
    key = uuid7_now()
    headers = {**owner, "Idempotency-Key": str(key)}
    first = client.post(path, headers=headers, json={})
    assert first.status_code == 202, first.text
    run_id = first.json()["id"]
    assert client.post(path, headers=headers, json={}).json()["id"] == run_id
    conflict = client.post(path, headers=headers, json={"changed": True})
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "idempotency_conflict"
    lookup = f"{path}/operations/{key}"
    assert client.get(lookup, headers=headers).json() == {
        "status": "completed",
        "run_id": run_id,
    }
    assert (
        client.get(lookup, headers={**viewer, "Idempotency-Key": str(key)}).status_code
        == 403
    )
    assert (
        client.get(
            lookup, headers={**outsider, "Idempotency-Key": str(key)}
        ).status_code
        == 404
    )
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        operation = session.scalar(
            select(StandaloneRunOperation).where(StandaloneRunOperation.id == key)
        )
        run = session.scalar(
            select(ExperimentRun).where(ExperimentRun.id == UUID(run_id))
        )
        assert operation is not None and run is not None
        operation.response_body = None
        operation.response_expires_at = datetime.now(timezone.utc) - timedelta(days=1)
        run.status = "completed"
        session.commit()
    replay = client.post(path, headers=headers, json={})
    assert replay.status_code == 202
    assert replay.json()["id"] == run_id
    assert replay.json()["status"] == "completed"


def test_uncommitted_and_expired_key_resolution(client, run_db_fixture):  # noqa: F811
    _, sessions, prefix, user = run_db_fixture
    _, _, owner, _, _, experiment = setup(client, sessions, prefix, user)
    path = experiment("Unknown")
    key = uuid7_now()
    headers = {**owner, "Idempotency-Key": str(key)}
    assert client.get(f"{path}/operations/{key}", headers=headers).json() == {
        "status": "outcome_unknown"
    }
    old = UUID(
        int=(
            int((datetime.now(timezone.utc) - timedelta(days=366)).timestamp() * 1000)
            << 80
        )
        | (7 << 76)
        | (2 << 62)
    )
    expired = client.post(path, headers={**owner, "Idempotency-Key": str(old)}, json={})
    assert expired.status_code == 409
    assert expired.json()["error"]["code"] == "operation_reconciliation_required"
