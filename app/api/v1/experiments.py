# ruff: noqa: E501
"""Tenant experiment management API."""

import asyncio
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.api.v1.authorization import (
    TENANT_ACCESS_RESPONSES,
    BrowserCurrentUser,
    CurrentUser,
    DatabaseSession,
    TenantAuthorization,
    require_browser_permission,
    require_permission,
)
from app.core.exceptions import ApplicationError
from app.tenancy.experiment_workflows import (
    authorize_workflow,
    operation_status,
    prepare,
    record,
    record_failure,
)
from app.tenancy.experiments import (
    create_experiment,
    delete_experiment,
    experiment_detail,
    get_experiment,
    list_experiments,
    update_experiment,
)
from app.tenancy.permissions import Permission

router = APIRouter(
    prefix="/tenants/{tenant_id}/experiments",
    tags=["experiments"],
    responses=TENANT_ACCESS_RESPONSES,
)
Reader = Annotated[
    TenantAuthorization,
    Depends(require_browser_permission(Permission.READ_IDENTITY_RESULTS)),
]
Editor = Annotated[
    TenantAuthorization,
    Depends(require_permission(Permission.MANAGE_EXPERIMENTS, for_update=True)),
]
BrowserEditor = Annotated[
    TenantAuthorization,
    Depends(require_browser_permission(Permission.MANAGE_EXPERIMENTS, for_update=True)),
]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]
Status = Literal["draft", "active", "archived"]


class CreateExperiment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name
    description: str | None = Field(default=None, max_length=2000)
    dataset_id: UUID
    provider_configuration_ids: list[UUID] = Field(min_length=1)


class UpdateExperiment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: Name | None = None
    description: str | None = Field(default=None, max_length=2000)
    dataset_id: UUID | None = None
    provider_configuration_ids: list[UUID] | None = None
    status: Status | None = None

    @model_validator(mode="after")
    def valid_patch(self):
        if not self.model_fields_set or any(
            key in self.model_fields_set and getattr(self, key) is None
            for key in ("name", "dataset_id", "provider_configuration_ids", "status")
        ):
            raise ValueError("Provide valid experiment changes")
        return self


class ModelSummary(BaseModel):
    id: UUID
    provider_configuration_id: UUID
    configuration_name: str
    provider: str
    model_name: str
    parameters: dict


class ExperimentResponse(BaseModel):
    id: UUID
    tenant_id: UUID
    name: str
    description: str | None
    dataset_id: UUID
    dataset_name: str
    status: Status
    created_at: datetime
    updated_at: datetime
    models: list[ModelSummary]


@router.post("", response_model=ExperimentResponse, status_code=201)
async def create(
    payload: CreateExperiment,
    request: Request,
    user: BrowserCurrentUser,
    access: BrowserEditor,
    session: DatabaseSession,
    workflow_id: Annotated[UUID | None, Header(alias="X-Workflow-Id")] = None,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict:
    context = await authorize_workflow(access, session, workflow_id is not None)
    if (workflow_id is None) != (idempotency_key is None):
        raise ApplicationError(
            "Workflow ID and operation key are required together.",
            code="invalid_operation_key",
            status_code=422,
        )

    def operation():
        row = None
        values = payload.model_dump()
        if workflow_id is not None and idempotency_key is not None:
            row, replay = prepare(
                session,
                context,
                user.id,
                workflow_id,
                "create",
                idempotency_key,
                values,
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
                    return replay["body"]
                try:
                    return experiment_detail(
                        session,
                        context,
                        get_experiment(session, context, UUID(replay["resource_id"])),
                    )
                except ApplicationError:
                    raise ApplicationError(
                        "Saved experiment cannot be reconciled automatically.",
                        code="workflow_reconciliation_required",
                        status_code=409,
                    ) from None

        def saved(experiment):
            if row is not None and idempotency_key is not None:
                body = ExperimentResponse.model_validate(
                    experiment_detail(session, context, experiment)
                ).model_dump(mode="json")
                record(
                    session,
                    row,
                    "create",
                    idempotency_key,
                    values,
                    None,
                    experiment.id,
                    201,
                    body,
                )

        try:
            experiment = create_experiment(
                session,
                context,
                user.id,
                values,
                request.app.state.settings,
                saved if row is not None else None,
            )
        except ApplicationError as exc:
            if row is not None and idempotency_key is not None:
                record_failure(
                    session,
                    context,
                    user.id,
                    workflow_id,
                    "create",
                    idempotency_key,
                    values,
                    None,
                    exc,
                )
            raise
        return experiment_detail(session, context, experiment)

    return await asyncio.to_thread(operation)


@router.get("", response_model=list[ExperimentResponse])
async def list_all(
    access: Reader,
    session: DatabaseSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    status_filter: Annotated[Status | None, Query(alias="status")] = None,
) -> list[dict]:
    context = await access()

    def operation():
        return [
            experiment_detail(session, context, item)
            for item in list_experiments(session, context, limit, offset, status_filter)
        ]

    return await asyncio.to_thread(operation)


@router.get("/{experiment_id}", response_model=ExperimentResponse)
async def retrieve(
    experiment_id: UUID, access: Reader, session: DatabaseSession
) -> dict:
    context = await access()
    return await asyncio.to_thread(
        lambda: experiment_detail(
            session, context, get_experiment(session, context, experiment_id)
        )
    )


@router.patch("/{experiment_id}", response_model=ExperimentResponse)
async def update(
    experiment_id: UUID,
    payload: UpdateExperiment,
    request: Request,
    user: BrowserCurrentUser,
    access: BrowserEditor,
    session: DatabaseSession,
    workflow_id: Annotated[UUID | None, Header(alias="X-Workflow-Id")] = None,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> dict:
    context = await authorize_workflow(access, session, workflow_id is not None)
    if (workflow_id is None) != (idempotency_key is None):
        raise ApplicationError(
            "Workflow ID and operation key are required together.",
            code="invalid_operation_key",
            status_code=422,
        )

    def operation():
        changes = payload.model_dump(exclude_unset=True)
        row = None
        if workflow_id is not None and idempotency_key is not None:
            if changes != {"status": "active"}:
                raise ApplicationError(
                    "Only activation supports workflow replay.",
                    code="invalid_operation_key",
                    status_code=422,
                )
            row, replay = prepare(
                session,
                context,
                user.id,
                workflow_id,
                "activate",
                idempotency_key,
                changes,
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
                    return replay["body"]
                try:
                    return experiment_detail(
                        session,
                        context,
                        get_experiment(session, context, experiment_id),
                    )
                except ApplicationError:
                    raise ApplicationError(
                        "Activated experiment cannot be reconciled automatically.",
                        code="workflow_reconciliation_required",
                        status_code=409,
                    ) from None

        def activated(experiment):
            if row is not None and idempotency_key is not None:
                body = ExperimentResponse.model_validate(
                    experiment_detail(session, context, experiment)
                ).model_dump(mode="json")
                record(
                    session,
                    row,
                    "activate",
                    idempotency_key,
                    changes,
                    experiment_id,
                    experiment.id,
                    200,
                    body,
                )

        try:
            experiment = update_experiment(
                session,
                context,
                user.id,
                experiment_id,
                changes,
                request.app.state.settings,
                activated if row is not None else None,
            )
        except ApplicationError as exc:
            if row is not None and idempotency_key is not None:
                record_failure(
                    session,
                    context,
                    user.id,
                    workflow_id,
                    "activate",
                    idempotency_key,
                    changes,
                    experiment_id,
                    exc,
                )
            raise
        return experiment_detail(session, context, experiment)

    return await asyncio.to_thread(operation)


@router.get("/workflows/{workflow_id}/operations/{step}")
async def lookup_operation(
    workflow_id: UUID,
    step: str,
    user: BrowserCurrentUser,
    access: BrowserEditor,
    session: DatabaseSession,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key")],
) -> dict:
    context = await access()
    return await asyncio.to_thread(
        operation_status, session, context, user.id, workflow_id, step, idempotency_key
    )


@router.delete("/{experiment_id}", status_code=204)
async def delete(
    experiment_id: UUID,
    user: CurrentUser,
    access: Editor,
    session: DatabaseSession,
) -> Response:
    await asyncio.to_thread(
        delete_experiment, session, await access(), user.id, experiment_id
    )
    return Response(status_code=204)
