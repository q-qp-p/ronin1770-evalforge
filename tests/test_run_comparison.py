"""P4-06 page compatibility and route contract."""

from types import SimpleNamespace
from uuid import uuid4

from app.tenancy.run_comparison import metric_availability, page_score_comparison_state


def test_compatibility_counts_distinct_scored_columns():
    v1, v2 = uuid4(), uuid4()

    def column(*versions):
        return {"evaluations": [{"rubric_version_id": version} for version in versions]}

    assert (
        page_score_comparison_state([column(v1, v2), column()]) == "insufficient_scores"
    )
    assert page_score_comparison_state([column(v1), column(v1)]) == "comparable"
    assert (
        page_score_comparison_state([column(v1), column(v2)])
        == "not_directly_comparable"
    )
    assert (
        page_score_comparison_state([column(v1, v2), column(v1)])
        == "not_directly_comparable"
    )


def test_comparison_route_requires_auth(client):
    tenant, experiment, run, item = (uuid4() for _ in range(4))
    path = (
        f"/api/v1/tenants/{tenant}/experiments/{experiment}"
        f"/runs/{run}/items/{item}/comparison"
    )
    assert client.get(path).status_code == 401
    assert (
        path.replace(str(tenant), "{tenant_id}")
        .replace(str(experiment), "{experiment_id}")
        .replace(str(run), "{run_id}")
        .replace(str(item), "{run_item_id}")
        in client.get("/openapi.json").json()["paths"]
    )


def test_metric_availability_uses_persisted_values_and_execution_state():
    fields = ("input_tokens", "output_tokens", "total_tokens", "latency_ms")
    assert metric_availability(None, "running") == dict.fromkeys(fields, "pending")
    assert metric_availability(None, "completed") == dict.fromkeys(
        fields, "unavailable"
    )
    response = SimpleNamespace(
        status="completed",
        input_tokens=0,
        output_tokens=None,
        total_tokens=None,
        latency_ms=12,
    )
    assert metric_availability(response, "completed") == {
        "input_tokens": "recorded",
        "output_tokens": "unavailable",
        "total_tokens": "unavailable",
        "latency_ms": "recorded",
    }
    response.status = "running"
    assert metric_availability(response, "running")["output_tokens"] == "pending"
    response.status = "failed"
    assert metric_availability(response, "failed")["output_tokens"] == "unavailable"
