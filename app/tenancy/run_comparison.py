"""Bounded, read-only comparison of one experiment run item."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApplicationError
from app.db.models.epic2 import ExperimentRunItem, ExperimentRunModel, ModelResponse
from app.db.models.evaluation import EvaluationSubmission, EvaluationTask, RubricVersion
from app.tenancy.access import TenantContext
from app.tenancy.experiment_runs import _safe_error, get_run


def page_score_comparison_state(columns: list[dict]) -> str:
    scored = [column for column in columns if column["evaluations"]]
    if len(scored) < 2:
        return "insufficient_scores"
    versions = {
        evaluation["rubric_version_id"]
        for column in scored
        for evaluation in column["evaluations"]
    }
    return "comparable" if len(versions) == 1 else "not_directly_comparable"


def metric_availability(
    response: ModelResponse | None, run_status: str
) -> dict[str, str]:
    state = response.status if response else run_status
    return {
        field: "recorded"
        if response is not None and getattr(response, field) is not None
        else "pending"
        if state in ("pending", "running")
        else "unavailable"
        for field in ("input_tokens", "output_tokens", "total_tokens", "latency_ms")
    }


def list_run_items(
    session: Session,
    context: TenantContext,
    experiment_id: UUID,
    run_id: UUID,
    limit: int,
    offset: int,
) -> dict:
    get_run(session, context, experiment_id, run_id)
    base = select(ExperimentRunItem).where(
        ExperimentRunItem.tenant_id == context.tenant_id,
        ExperimentRunItem.experiment_run_id == run_id,
    )
    total = session.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = session.scalars(
        base.order_by(ExperimentRunItem.ordinal, ExperimentRunItem.id)
        .limit(limit)
        .offset(offset)
    ).all()
    return {
        "items": [
            {
                "run_item_id": row.id,
                "dataset_item_id": row.dataset_item_id,
                "ordinal": row.ordinal,
                "prompt": row.prompt,
            }
            for row in rows
        ],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def compare_run_item(
    session: Session,
    context: TenantContext,
    experiment_id: UUID,
    run_id: UUID,
    run_item_id: UUID,
    limit: int,
    offset: int,
) -> dict:
    run = get_run(session, context, experiment_id, run_id)
    item = session.scalar(
        select(ExperimentRunItem).where(
            ExperimentRunItem.tenant_id == context.tenant_id,
            ExperimentRunItem.experiment_run_id == run_id,
            ExperimentRunItem.id == run_item_id,
        )
    )
    if item is None:
        raise ApplicationError(
            "Run item not found.", code="run_item_not_found", status_code=404
        )

    model_base = select(ExperimentRunModel).where(
        ExperimentRunModel.tenant_id == context.tenant_id,
        ExperimentRunModel.experiment_run_id == run_id,
    )
    total = session.scalar(select(func.count()).select_from(model_base.subquery())) or 0
    models = session.scalars(
        model_base.order_by(ExperimentRunModel.id).limit(limit).offset(offset)
    ).all()
    model_ids = [model.id for model in models]
    responses = (
        {
            row.experiment_run_model_id: row
            for row in session.scalars(
                select(ModelResponse).where(
                    ModelResponse.tenant_id == context.tenant_id,
                    ModelResponse.experiment_run_id == run_id,
                    ModelResponse.experiment_run_item_id == run_item_id,
                    ModelResponse.experiment_run_model_id.in_(model_ids),
                )
            )
        }
        if model_ids
        else {}
    )
    response_ids = [row.id for row in responses.values()]
    tasks = (
        session.scalars(
            select(EvaluationTask).where(
                EvaluationTask.tenant_id == context.tenant_id,
                EvaluationTask.response_id.in_(response_ids),
                EvaluationTask.state.in_(("pending", "submitted")),
            )
        ).all()
        if response_ids
        else []
    )
    task_ids = [task.id for task in tasks if task.state == "submitted"]
    submissions = (
        {
            row.task_id: row
            for row in session.scalars(
                select(EvaluationSubmission).where(
                    EvaluationSubmission.tenant_id == context.tenant_id,
                    EvaluationSubmission.task_id.in_(task_ids),
                )
            )
        }
        if task_ids
        else {}
    )
    version_ids = {task.rubric_version_id for task in tasks if task.id in submissions}
    versions = (
        {
            row.id: row
            for row in session.scalars(
                select(RubricVersion).where(
                    RubricVersion.tenant_id == context.tenant_id,
                    RubricVersion.id.in_(version_ids),
                )
            )
        }
        if version_ids
        else {}
    )
    tasks_by_response: dict[UUID, list[EvaluationTask]] = {}
    for task in tasks:
        tasks_by_response.setdefault(task.response_id, []).append(task)

    columns = []
    for model in models:
        response = responses.get(model.id)
        current_tasks = tasks_by_response.get(response.id, []) if response else []
        evaluations = []
        for task in sorted(current_tasks, key=lambda row: str(row.id)):
            submission = submissions.get(task.id) if task.state == "submitted" else None
            if submission is None:
                continue
            version = versions[task.rubric_version_id]
            evaluations.append(
                {
                    "submission_id": submission.id,
                    "rubric_version_id": version.id,
                    "rubric_version": version.version,
                    "rubric_name": version.name,
                    "criteria": version.criteria,
                    "scores": submission.scores,
                }
            )
        error_code, error_message = _safe_error(response) if response else (None, None)
        columns.append(
            {
                "run_model_id": model.id,
                "experiment_model_id": model.experiment_model_id,
                "provider_configuration_id": model.provider_configuration_id,
                "provider_name": model.provider_name,
                "model_name": model.model_name,
                "parameters": model.parameters,
                "response_id": response.id if response else None,
                "execution_state": response.status if response else "not_recorded",
                "response_text": response.response_text if response else None,
                "attempt_count": response.attempt_count if response else None,
                "input_tokens": response.input_tokens if response else None,
                "output_tokens": response.output_tokens if response else None,
                "total_tokens": response.total_tokens if response else None,
                "latency_ms": response.latency_ms if response else None,
                "metric_availability": metric_availability(response, run.status),
                "error_code": error_code,
                "error_message": error_message,
                "evaluation_state": "evaluated"
                if evaluations
                else "awaiting_evaluation"
                if current_tasks
                else "not_assigned",
                "evaluations": evaluations,
            }
        )
    scored_columns = sum(bool(column["evaluations"]) for column in columns)
    return {
        "run_id": run.id,
        "run_status": run.status,
        "run_item_id": item.id,
        "dataset_item_id": item.dataset_item_id,
        "ordinal": item.ordinal,
        "prompt": item.prompt,
        "context": item.context,
        "reference_response": item.reference_response,
        "columns": columns,
        "page_score_comparison_state": page_score_comparison_state(columns),
        "scored_column_count": scored_columns,
        "evaluation_count": sum(len(column["evaluations"]) for column in columns),
        "total": total,
        "limit": limit,
        "offset": offset,
    }
