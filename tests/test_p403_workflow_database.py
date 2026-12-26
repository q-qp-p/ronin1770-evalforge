# ruff: noqa: E501
"""P4-03 retry, transition, and tenant contracts on migrated PostgreSQL."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from sqlalchemy import select

from app.db.models import (
    DatasetItem,
    ExperimentRun,
    ModelProvider,
    ProviderConfiguration,
)
from app.db.models.experiment_workflow import ExperimentOperation, ExperimentWorkflow
from app.db.tenant_context import set_identity, set_tenant
from tests.test_tenant_api import tenant_db as workflow_db_fixture  # noqa: F401


def uuid7_now() -> UUID:
    return UUID(
        int=(int(datetime.now(timezone.utc).timestamp() * 1000) << 80)
        | (7 << 76)
        | (2 << 62)
        | (uuid4().int & ((1 << 62) - 1))
    )


def patch(client, path, headers, body):
    return asyncio.run(client._request("PATCH", path, headers=headers, json=body))


def test_create_replay_dependency_change_and_expired_operation(
    client,
    workflow_db_fixture,  # noqa: F811
):  # noqa: F811
    _, sessions, prefix, user = workflow_db_fixture
    owner_id, owner = user()
    _, viewer = user()
    tenant = client.post(
        "/api/v1/tenants",
        headers=owner,
        json={"name": "Workflow", "slug": prefix + "-workflow"},
    ).json()["id"]
    client.post(
        f"/api/v1/tenants/{tenant}/memberships",
        headers=owner,
        json={"user_id": str(_), "role": "viewer"},
    )
    dataset = client.post(
        f"/api/v1/tenants/{tenant}/datasets", headers=owner, json={"name": "Empty"}
    ).json()["id"]
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        provider = session.scalar(
            select(ModelProvider.id).where(ModelProvider.name == "OpenAI")
        )
        config = ProviderConfiguration(
            tenant_id=UUID(tenant),
            provider_id=provider,
            name="Model",
            model="test-model",
            encrypted_credentials=b"test",
            settings={},
        )
        session.add(config)
        session.commit()
        config_id = str(config.id)
    base = f"/api/v1/tenants/{tenant}/experiments"
    payload = {
        "name": "Trial",
        "dataset_id": dataset,
        "provider_configuration_ids": [config_id],
    }
    assert (
        client.post(
            base, headers=owner, json={**payload, "provider_configuration_ids": []}
        ).status_code
        == 422
    )
    failed_workflow = uuid7_now()
    failed_headers = {
        **owner,
        "X-Workflow-Id": str(failed_workflow),
        "Idempotency-Key": "failed-create",
    }
    invalid_dataset = {**payload, "dataset_id": str(uuid4())}
    assert (
        client.post(base, headers=failed_headers, json=invalid_dataset).status_code
        == 404
    )
    changed_failure = client.post(
        base, headers=failed_headers, json={**invalid_dataset, "name": "Changed"}
    )
    assert changed_failure.status_code == 409
    assert changed_failure.json()["error"]["code"] == "idempotency_conflict"
    workflow_id = uuid7_now()
    keyed = {
        **owner,
        "X-Workflow-Id": str(workflow_id),
        "Idempotency-Key": f"{workflow_id}:create",
    }
    with ThreadPoolExecutor(max_workers=2) as pool:
        simultaneous = list(
            pool.map(lambda _: client.post(base, headers=keyed, json=payload), range(2))
        )
    created = next(
        (response for response in simultaneous if response.status_code == 201), None
    )
    assert created is not None, [response.text for response in simultaneous]
    assert all(response.status_code in (201, 409) for response in simultaneous)
    for response in simultaneous:
        if response.status_code == 201:
            assert response.json()["id"] == created.json()["id"]
        else:
            assert response.json()["error"]["code"] == "operation_in_progress"
    experiment_id = created.json()["id"]
    assert created.json()["status"] == "draft"
    archive = client.post(
        f"/api/v1/tenants/{tenant}/datasets/{dataset}/archive", headers=owner, json={}
    )
    assert archive.status_code == 200
    assert (
        client.post(base, headers=owner, json={**payload, "name": "Other"}).status_code
        == 422
    )
    replay = client.post(base, headers=keyed, json=payload)
    assert replay.status_code == 201 and replay.json()["id"] == experiment_id
    mismatch = client.post(base, headers=keyed, json={**payload, "name": "Changed"})
    assert (
        mismatch.status_code == 409
        and mismatch.json()["error"]["code"] == "idempotency_conflict"
    )
    status_path = f"{base}/workflows/{workflow_id}/operations/create"
    lookup = client.get(status_path, headers=keyed)
    assert lookup.status_code == 200 and lookup.json()["resource_id"] == experiment_id
    assert (
        client.get(
            status_path, headers={**viewer, "Idempotency-Key": keyed["Idempotency-Key"]}
        ).status_code
        == 403
    )
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        operation = session.scalar(
            select(ExperimentOperation).where(
                ExperimentOperation.workflow_id == workflow_id
            )
        )
        operation.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        session.commit()
    assert client.post(base, headers=keyed, json=payload).json()["id"] == experiment_id
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        workflow = session.scalar(
            select(ExperimentWorkflow).where(ExperimentWorkflow.id == workflow_id)
        )
        workflow.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        session.commit()
    expired = client.post(base, headers=keyed, json=payload)
    assert (
        expired.status_code == 409
        and expired.json()["error"]["code"] == "workflow_reconciliation_required"
    )


def test_partial_activation_and_run_replay(client, workflow_db_fixture):  # noqa: F811
    _, sessions, prefix, user = workflow_db_fixture
    owner_id, owner = user()
    tenant = client.post(
        "/api/v1/tenants",
        headers=owner,
        json={"name": "Workflow", "slug": prefix + "-run"},
    ).json()["id"]
    dataset = client.post(
        f"/api/v1/tenants/{tenant}/datasets", headers=owner, json={"name": "Empty"}
    ).json()["id"]
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        provider = session.scalar(
            select(ModelProvider.id).where(ModelProvider.name == "OpenAI")
        )
        config = ProviderConfiguration(
            tenant_id=UUID(tenant),
            provider_id=provider,
            name="Model",
            model="test-model",
            encrypted_credentials=b"test",
            settings={},
        )
        session.add(config)
        session.commit()
        config_id = str(config.id)
    base = f"/api/v1/tenants/{tenant}/experiments"
    workflow_id = uuid7_now()
    common = {**owner, "X-Workflow-Id": str(workflow_id)}
    created = client.post(
        base,
        headers={**common, "Idempotency-Key": "create"},
        json={
            "name": "Trial",
            "dataset_id": dataset,
            "provider_configuration_ids": [config_id],
        },
    )
    assert created.status_code == 201, created.text
    path = f"{base}/{created.json()['id']}"
    activate_headers = {**common, "Idempotency-Key": "activate-failed"}
    failed = patch(client, path, activate_headers, {"status": "active"})
    assert (
        failed.status_code == 422
        and failed.json()["error"]["code"] == "experiment_dataset_empty"
    )
    assert (
        patch(client, path, activate_headers, {"status": "active"}).status_code == 422
    )
    assert (
        client.get(
            f"{base}/workflows/{workflow_id}/operations/activate",
            headers=activate_headers,
        ).json()["status"]
        == "failed"
    )
    assert client.get(path, headers=owner).json()["status"] == "draft"
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        session.add(
            DatasetItem(
                tenant_id=UUID(tenant),
                dataset_id=UUID(dataset),
                ordinal=0,
                prompt="Hello",
            )
        )
        session.commit()
    activate_headers = {**common, "Idempotency-Key": "activate"}
    activated = patch(client, path, activate_headers, {"status": "active"})
    assert activated.status_code == 200, activated.text
    assert (
        patch(client, path, activate_headers, {"status": "active"}).status_code == 200
    )
    run_path = f"{path}/runs"
    run_headers = {**common, "Idempotency-Key": "run-failed"}
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        config = session.scalar(
            select(ProviderConfiguration).where(
                ProviderConfiguration.id == UUID(config_id)
            )
        )
        config.is_active = False
        session.commit()
    failed_run = client.post(run_path, headers=run_headers, json={})
    assert failed_run.status_code == 422
    assert client.post(run_path, headers=run_headers, json={}).status_code == 422
    assert client.get(path, headers=owner).json()["status"] == "active"
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        config = session.scalar(
            select(ProviderConfiguration).where(
                ProviderConfiguration.id == UUID(config_id)
            )
        )
        config.is_active = True
        session.commit()
    run_headers = {**common, "Idempotency-Key": "run"}
    with ThreadPoolExecutor(max_workers=2) as pool:
        concurrent = list(
            pool.map(
                lambda _: client.post(run_path, headers=run_headers, json={}), range(2)
            )
        )
    successful = [response for response in concurrent if response.status_code == 202]
    assert successful, [response.text for response in concurrent]
    first = successful[0]
    assert all(x.status_code in (202, 409) for x in concurrent)
    for response in concurrent:
        if response.status_code == 202:
            assert response.json()["id"] == first.json()["id"]
        else:
            assert response.json()["error"]["code"] == "operation_in_progress"
    assert (
        client.post(run_path, headers=run_headers, json={}).json()["id"]
        == first.json()["id"]
    )
    with sessions() as session:
        set_identity(session, owner_id)
        set_tenant(session, UUID(tenant))
        runs = session.scalars(
            select(ExperimentRun).where(
                ExperimentRun.experiment_id == UUID(created.json()["id"])
            )
        ).all()
        assert [str(run.id) for run in runs] == [first.json()["id"]]
    assert (
        client.get(
            f"{base}/workflows/{workflow_id}/operations/run", headers=run_headers
        ).json()["resource_id"]
        == first.json()["id"]
    )
