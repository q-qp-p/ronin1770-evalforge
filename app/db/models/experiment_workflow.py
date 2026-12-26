"""Durable identity and short-lived response records for experiment workflows."""

import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class ExperimentWorkflow(Base):
    __tablename__ = "experiment_workflows"
    __table_args__ = (
        UniqueConstraint("tenant_id", "id", name="uq_experiment_workflows_tenant_id"),
        UniqueConstraint(
            "tenant_id", "create_key_hash", name="uq_experiment_workflow_create_key"
        ),
        UniqueConstraint(
            "tenant_id", "activate_key_hash", name="uq_experiment_workflow_activate_key"
        ),
        UniqueConstraint(
            "tenant_id", "run_key_hash", name="uq_experiment_workflow_run_key"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("evalforge.tenants.id", ondelete="CASCADE"),
        nullable=False,
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    create_key_hash: Mapped[str | None] = mapped_column(String(64))
    create_payload_hash: Mapped[str | None] = mapped_column(String(64))
    activate_key_hash: Mapped[str | None] = mapped_column(String(64))
    activate_payload_hash: Mapped[str | None] = mapped_column(String(64))
    run_key_hash: Mapped[str | None] = mapped_column(String(64))
    run_payload_hash: Mapped[str | None] = mapped_column(String(64))
    experiment_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    run_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    failed_attempts: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )


class ExperimentOperation(Base):
    __tablename__ = "experiment_operations"
    __table_args__ = (
        ForeignKeyConstraint(
            ["tenant_id", "workflow_id"],
            [
                "evalforge.experiment_workflows.tenant_id",
                "evalforge.experiment_workflows.id",
            ],
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workflow_id",
            "step",
            "key_hash",
            name="uq_experiment_operation_attempt",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    workflow_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    step: Mapped[str] = mapped_column(String(16), nullable=False)
    key_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    response_status: Mapped[int] = mapped_column(nullable=False)
    response_body: Mapped[dict] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
