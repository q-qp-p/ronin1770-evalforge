"""P4-06 page compatibility and route contract."""

from uuid import uuid4

from app.tenancy.run_comparison import page_score_comparison_state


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
