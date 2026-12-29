# ruff: noqa: E501
"""Experiment run creation, progress, and results."""

import asyncio
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Header, Query, Request
from pydantic import BaseModel

from app.api.v1.authorization import (
    TENANT_ACCESS_RESPONSES,
    BrowserCurrentUser,
    DatabaseSession,
    TenantAuthorization,
    require_browser_permission,
)
from app.core.exceptions import ApplicationError
from app.model_adapters.errors import AdapterErrorCode
from app.tenancy.experiment_runs import (
    count_runs,
    create_run,
    get_result,
    get_run,
    list_combinations,
    list_results,
    list_runs,
    run_summary,
)
from app.tenancy.experiment_workflows import (
    authorize_workflow,
    prepare,
    record,
    record_failure,
)
from app.tenancy.experiments import get_experiment
from app.tenancy.permissions import Permission
from app.tenancy.run_comparison import compare_run_item, list_run_items
from app.tenancy.standalone_run_operations import (
    find as find_standalone,
)
from app.tenancy.standalone_run_operations import (
    record as record_standalone,
)

router = APIRouter(
    prefix="/tenants/{tenant_id}/experiments/{experiment_id}/runs",
    tags=["experiment-runs"],
    responses=TENANT_ACCESS_RESPONSES,
)
BrowserWriter = Annotated[
    TenantAuthorization,
    Depends(require_browser_permission(Permission.MANAGE_EXPERIMENTS, for_update=True)),
]
BrowserReader = Annotated[
    TenantAuthorization,
    Depends(require_browser_permission(Permission.READ_IDENTITY_RESULTS)),
]


class RunResponse(BaseModel):
    id: UUID
    tenant_id: UUID
    experiment_id: UUID
    status: str
    execution_version: int
    total_combinations: int
    completed_combinations: int
    successful_combinations: int
    failed_combinations: int
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    failure_summary: str | None


class RunPage(BaseModel):
    items: list[RunResponse]
    total: int
    limit: int
    offset: int


class RunItemSummary(BaseModel):
    run_item_id: UUID
    dataset_item_id: UUID
    ordinal: int
    prompt: str


class RunItemPage(BaseModel):
    items: list[RunItemSummary]
    total: int
    limit: int
    offset: int


class SubmittedComparison(BaseModel):
    submission_id: UUID
    rubric_version_id: UUID
    rubric_version: int
    rubric_name: str
    criteria: list[dict]
    scores: list[dict]


class ComparisonColumn(BaseModel):
    run_model_id: UUID
    experiment_model_id: UUID
    provider_configuration_id: UUID | None
    provider_name: str
    model_name: str
    parameters: dict
    response_id: UUID | None
    execution_state: Literal[
        "not_recorded", "pending", "running", "completed", "failed"
    ]
    response_text: str | None
    attempt_count: int | None
    input_tokens: int | None
    output_tokens: int | None
    total_tokens: int | None
    latency_ms: int | None
    metric_availability: dict[
        Literal["input_tokens", "output_tokens", "total_tokens", "latency_ms"],
        Literal["recorded", "pending", "unavailable", "not_applicable"],
    ]
    error_code: str | None
    error_message: str | None
    evaluation_state: Literal["not_assigned", "awaiting_evaluation", "evaluated"]
    evaluations: list[SubmittedComparison]


class RunItemComparison(BaseModel):
    run_id: UUID
    run_status: str
    run_item_id: UUID
    dataset_item_id: UUID
    ordinal: int
    prompt: str
    context: str | None
    reference_response: str | None
    columns: list[ComparisonColumn]
    page_score_comparison_state: Literal[
        "insufficient_scores", "not_directly_comparable", "comparable"
    ]
    scored_column_count: int
    evaluation_count: int
    total: int
    limit: int
    offset: int


class ResultResponse(BaseModel):
    id: UUID
    dataset_item_id: UUID
    experiment_model_id: UUID
    experiment_run_item_id: UUID
    experiment_run_model_id: UUID
    status: str
    response_text: str | None
    input_tokens: int | None
    output_tokens: int | None
    total_tokens: int | None
    latency_ms: int | None
    finish_reason: str | None
    provider_response_id: str | None
    attempt_count: int
    error_code: str | None
    error_message: str | None
    prompt: str
    context: str | None
    reference_response: str | None
    ordinal: int
    provider_configuration_id: UUID | None
    provider_name: str
    model_name: str


class CombinationResponse(BaseModel):
    response_id: UUID | None
    dataset_item_id: UUID
    experiment_run_item_id: UUID
    ordinal: int
    prompt: str
    context: str | None
    reference_response: str | None
    experiment_model_id: UUID
    experiment_run_model_id: UUID
    provider_configuration_id: UUID | None
    provider_name: str
    model_name: str
    status: Literal["pending", "running", "completed", "failed"]
    response_text: str | None
    input_tokens: int | None
    output_tokens: int | None
    total_tokens: int | None
    attempt_count: int
    error_code: str | None
    error_message: str | None


class CombinationPage(BaseModel):
    items: list[CombinationResponse]
    total: int
    limit: int
    offset: int


class RunModelSnapshot(BaseModel):
    experiment_model_id: UUID
    provider_configuration_id: UUID | None
    provider_name: str
    model_name: str


class RunSummary(BaseModel):
    dataset_item_count: int
    models: list[RunModelSnapshot]
    input_tokens: int | None
    output_tokens: int | None
    total_tokens: int | None


@router.post("", status_code=202, response_model=RunResponse)
async def create(
    experiment_id: UUID,
    user: BrowserCurrentUser,
    access: BrowserWriter,
    session: DatabaseSession,
    request: Request,
    payload: Annotated[dict | None, Body()] = None,
    workflow_id: Annotated[UUID | None, Header(alias="X-Workflow-Id")] = None,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> RunResponse:
    payload = payload or {}
    context = await authorize_workflow(access, session, workflow_id is not None)
    if workflow_id is not None and idempotency_key is None:
        raise ApplicationError(
            "Workflow ID and operation key are required together.",
            code="invalid_operation_key",
            status_code=422,
        )
    settings = request.app.state.settings

    def operation():
        row = None
        standalone_key = None
        if workflow_id is None and idempotency_key is not None:
            try:
                standalone_key = UUID(idempotency_key)
            except ValueError:
                raise ApplicationError(
                    "Invalid operation key.",
                    code="invalid_operation_key",
                    status_code=422,
                ) from None
            # This row lock serializes same-key attempts across API replicas.
            get_experiment(session, context, experiment_id, lock=True)
            prior = find_standalone(
                session, context, user.id, experiment_id, standalone_key, payload
            )
            if prior is not None:
                if (
                    prior.response_body is not None
                    and prior.response_expires_at > datetime.now(timezone.utc)
                ):
                    return RunResponse.model_validate(prior.response_body)
                return RunResponse.model_validate(
                    get_run(session, context, experiment_id, prior.run_id),
                    from_attributes=True,
                )
        if payload:
            raise ApplicationError(
                "Run launch body must be empty.",
                code="invalid_run_payload",
                status_code=422,
            )
        if workflow_id is not None and idempotency_key is not None:
            row, replay = prepare(
                session,
                context,
                user.id,
                workflow_id,
                "run",
                idempotency_key,
                {},
                experiment_id,
            )
            if replay:
                if replay.get("failed"):
                    error = replay["body"]["error"]
                    raise ApplicationError(
                        error["message"],
                        code=error["code"],
                        status_code=replay["status"],
                    )
                if "body" in replay:
                    return RunResponse.model_validate(replay["body"])
                try:
                    return RunResponse.model_validate(
                        get_run(
                            session, context, experiment_id, UUID(replay["resource_id"])
                        ),
                        from_attributes=True,
                    )
                except ApplicationError:
                    raise ApplicationError(
                        "Run cannot be reconciled automatically.",
                        code="workflow_reconciliation_required",
                        status_code=409,
                    ) from None

        def triggered(run):
            if standalone_key is not None:
                body = RunResponse.model_validate(run, from_attributes=True).model_dump(
                    mode="json"
                )
                record_standalone(
                    session,
                    context,
                    user.id,
                    experiment_id,
                    standalone_key,
                    run.id,
                    body,
                )
            if row is not None and idempotency_key is not None:
                body = RunResponse.model_validate(run, from_attributes=True).model_dump(
                    mode="json"
                )
                record(
                    session,
                    row,
                    "run",
                    idempotency_key,
                    {},
                    experiment_id,
                    run.id,
                    202,
                    body,
                )

        try:
            run = create_run(
                session,
                context,
                user.id,
                experiment_id,
                settings.max_experiment_combinations,
                settings.model_adapter_timeout_seconds,
                settings,
                triggered if row is not None or standalone_key is not None else None,
            )
        except ApplicationError as exc:
            if row is not None and idempotency_key is not None:
                record_failure(
                    session,
                    context,
                    user.id,
                    workflow_id,
                    "run",
                    idempotency_key,
                    {},
                    experiment_id,
                    exc,
                )
            raise
        return RunResponse.model_validate(run, from_attributes=True)

    return await asyncio.to_thread(operation)


@router.get("/operations/{operation_id}")
async def standalone_operation_status(
    experiment_id: UUID,
    operation_id: UUID,
    user: BrowserCurrentUser,
    access: BrowserWriter,
    session: DatabaseSession,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key")],
) -> dict:
    context = await access()
    if idempotency_key != str(operation_id):
        raise ApplicationError(
            "Operation key conflicts with lookup.",
            code="idempotency_conflict",
            status_code=409,
        )

    def lookup():
        row = find_standalone(session, context, user.id, experiment_id, operation_id)
        if row is None:
            return {"status": "outcome_unknown"}
        return {"status": "completed", "run_id": str(row.run_id)}

    return await asyncio.to_thread(lookup)


@router.get("", response_model=list[RunResponse])
async def list_all(
    experiment_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[RunResponse]:
    context = await access()
    rows = await asyncio.to_thread(
        list_runs, session, context, experiment_id, limit, offset
    )
    return [RunResponse.model_validate(row, from_attributes=True) for row in rows]


@router.get("/history", response_model=RunPage)
async def history(
    experiment_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> RunPage:
    context = await access()
    rows, total = await asyncio.to_thread(
        lambda: (
            list_runs(session, context, experiment_id, limit, offset),
            count_runs(session, context, experiment_id),
        )
    )
    return RunPage(
        items=[RunResponse.model_validate(row, from_attributes=True) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{run_id}", response_model=RunResponse)
async def retrieve(
    experiment_id: UUID, run_id: UUID, access: BrowserReader, session: DatabaseSession
) -> RunResponse:
    context = await access()
    row = await asyncio.to_thread(get_run, session, context, experiment_id, run_id)
    return RunResponse.model_validate(row, from_attributes=True)


@router.get("/{run_id}/results", response_model=list[ResultResponse])
async def results(
    experiment_id: UUID,
    run_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    dataset_item_id: UUID | None = None,
    experiment_model_id: UUID | None = None,
    status: Literal["completed", "failed"] | None = None,
) -> list[ResultResponse]:
    context = await access()
    rows = await asyncio.to_thread(
        list_results,
        session,
        context,
        experiment_id,
        run_id,
        limit,
        offset,
        dataset_item_id,
        experiment_model_id,
        status,
    )
    return [ResultResponse.model_validate(row, from_attributes=True) for row in rows]


@router.get("/{run_id}/results/{result_id}", response_model=ResultResponse)
async def result(
    experiment_id: UUID,
    run_id: UUID,
    result_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
) -> ResultResponse:
    context = await access()
    row = await asyncio.to_thread(
        get_result, session, context, experiment_id, run_id, result_id
    )
    return ResultResponse.model_validate(row, from_attributes=True)


@router.get("/{run_id}/combinations", response_model=CombinationPage)
async def combinations(
    experiment_id: UUID,
    run_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
    experiment_model_id: UUID | None = None,
    status: Literal["pending", "running", "completed", "failed"] | None = None,
    dataset_item_id: UUID | None = None,
    error_category: AdapterErrorCode | None = None,
) -> CombinationPage:
    context = await access()
    page = await asyncio.to_thread(
        list_combinations,
        session,
        context,
        experiment_id,
        run_id,
        limit,
        offset,
        experiment_model_id,
        status,
        dataset_item_id,
        error_category,
    )
    return CombinationPage.model_validate(page)


@router.get("/{run_id}/items", response_model=RunItemPage)
async def run_items(
    experiment_id: UUID,
    run_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> RunItemPage:
    context = await access()
    page = await asyncio.to_thread(
        list_run_items, session, context, experiment_id, run_id, limit, offset
    )
    return RunItemPage.model_validate(page)


@router.get(
    "/{run_id}/items/{run_item_id}/comparison", response_model=RunItemComparison
)
async def run_item_comparison(
    experiment_id: UUID,
    run_id: UUID,
    run_item_id: UUID,
    access: BrowserReader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=25)] = 10,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> RunItemComparison:
    context = await access()
    result = await asyncio.to_thread(
        compare_run_item,
        session,
        context,
        experiment_id,
        run_id,
        run_item_id,
        limit,
        offset,
    )
    return RunItemComparison.model_validate(result)


@router.get("/{run_id}/summary", response_model=RunSummary)
async def summary(
    experiment_id: UUID, run_id: UUID, access: BrowserReader, session: DatabaseSession
) -> RunSummary:
    context = await access()
    return RunSummary.model_validate(
        await asyncio.to_thread(run_summary, session, context, experiment_id, run_id)
    )
