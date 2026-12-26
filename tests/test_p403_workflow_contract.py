"""P4-03 schema and identity rules that run without a database."""

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from app.api.v1.experiments import CreateExperiment
from app.tenancy.experiment_workflows import _payload_hash, _valid_new_id


def uuid7_at(moment: datetime) -> UUID:
    millis = int(moment.timestamp() * 1000)
    return UUID(int=(millis << 80) | (7 << 76) | (2 << 62))


def test_create_requires_model_and_dataset() -> None:
    with pytest.raises(ValidationError):
        CreateExperiment(
            name="Trial", dataset_id=uuid4(), provider_configuration_ids=[]
        )
    with pytest.raises(ValidationError):
        CreateExperiment(name="Trial", provider_configuration_ids=[uuid4()])


def test_workflow_identity_expires_and_rejects_old_or_future_ids() -> None:
    now = datetime.now(timezone.utc)
    assert _valid_new_id(uuid7_at(now))
    assert not _valid_new_id(uuid4())
    assert not _valid_new_id(uuid7_at(now - timedelta(days=366)))
    assert not _valid_new_id(uuid7_at(now + timedelta(days=1)))


def test_create_payload_hash_is_order_independent_for_model_selection() -> None:
    one, two = uuid4(), uuid4()
    base = {"name": "Trial", "dataset_id": uuid4(), "description": None}
    first = _payload_hash(
        "create", None, {**base, "provider_configuration_ids": [one, two]}
    )
    reordered = _payload_hash(
        "create", None, {**base, "provider_configuration_ids": [two, one]}
    )
    changed = _payload_hash(
        "create", None, {**base, "provider_configuration_ids": [one]}
    )
    assert first == reordered
    assert first != changed
