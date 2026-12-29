"""SQLAlchemy domain models."""

from app.db.models.audit_log import AuditLog
from app.db.models.auth_rate_limit import AuthRateLimit
from app.db.models.epic2 import (
    Dataset,
    DatasetItem,
    Experiment,
    ExperimentModel,
    ExperimentRun,
    ExperimentRunItem,
    ExperimentRunModel,
    ModelProvider,
    ModelResponse,
    ProviderConfiguration,
)
from app.db.models.evaluation import (
    EvaluationAssignment,
    EvaluationDraft,
    EvaluationSubmission,
    EvaluationTask,
    Rubric,
    RubricVersion,
)
from app.db.models.experiment_workflow import ExperimentOperation, ExperimentWorkflow
from app.db.models.standalone_run_operation import StandaloneRunOperation
from app.db.models.membership import Membership
from app.db.models.membership_invitation import MembershipInvitation
from app.db.models.password_reset_token import PasswordResetToken
from app.db.models.refresh_token import RefreshToken
from app.db.models.role import Role
from app.db.models.tenant import Tenant
from app.db.models.user import User
from app.db.models.web_session import WebSession

ALL_MODELS = (
    AuditLog,
    AuthRateLimit,
    Membership,
    MembershipInvitation,
    RefreshToken,
    Role,
    Tenant,
    User,
    Dataset,
    DatasetItem,
    ModelProvider,
    ProviderConfiguration,
    Experiment,
    ExperimentModel,
    ExperimentRun,
    ExperimentRunItem,
    ExperimentRunModel,
    ModelResponse,
    PasswordResetToken,
    WebSession,
    Rubric,
    RubricVersion,
    EvaluationAssignment,
    EvaluationTask,
    EvaluationDraft,
    EvaluationSubmission,
    ExperimentWorkflow,
    ExperimentOperation,
)

__all__ = [
    "ALL_MODELS",
    "AuditLog",
    "AuthRateLimit",
    "Membership",
    "MembershipInvitation",
    "PasswordResetToken",
    "RefreshToken",
    "Role",
    "Tenant",
    "User",
    "WebSession",
]
