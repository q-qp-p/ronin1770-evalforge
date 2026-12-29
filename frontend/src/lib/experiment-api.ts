import { ApiError, normalizeError } from './api';
import { csrfToken } from './csrf';

export type Experiment = {
  id: string;
  tenant_id: string;
  name: string;
  description: string | null;
  dataset_id: string;
  dataset_name: string;
  status: 'draft' | 'active' | 'archived';
  created_at: string;
  updated_at: string;
  models: {
    id: string;
    provider_configuration_id: string;
    configuration_name: string;
    provider: string;
    model_name: string;
  }[];
};

export type ProviderConfiguration = {
  id: string;
  name: string;
  provider: string;
  model: string | null;
  is_active: boolean;
};
export type ExperimentRun = {
  id: string;
  experiment_id: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  total_combinations?: number;
  completed_combinations?: number;
  successful_combinations?: number;
  failed_combinations?: number;
  failure_summary?: string | null;
};

export type RunPage = {
  items: ExperimentRun[];
  total: number;
  limit: number;
  offset: number;
};

export type RunCombination = {
  response_id: string | null;
  dataset_item_id: string;
  experiment_run_item_id: string;
  ordinal: number;
  prompt: string;
  context: string | null;
  reference_response: string | null;
  experiment_model_id: string;
  experiment_run_model_id: string;
  provider_configuration_id: string | null;
  provider_name: string;
  model_name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  response_text: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  attempt_count: number;
  error_code: string | null;
  error_message: string | null;
};

export type RunResult = RunCombination & {
  id: string;
  status: 'completed' | 'failed';
  latency_ms: number | null;
  finish_reason: string | null;
  provider_response_id: string | null;
};

export type CombinationPage = {
  items: RunCombination[];
  total: number;
  limit: number;
  offset: number;
};

export type RunItemPage = {
  items: {
    run_item_id: string;
    dataset_item_id: string;
    ordinal: number;
    prompt: string;
  }[];
  total: number;
  limit: number;
  offset: number;
};

export type RunItemComparison = {
  run_id: string;
  run_status: ExperimentRun['status'];
  run_item_id: string;
  dataset_item_id: string;
  ordinal: number;
  prompt: string;
  context: string | null;
  reference_response: string | null;
  columns: {
    run_model_id: string;
    experiment_model_id: string;
    provider_configuration_id: string | null;
    provider_name: string;
    model_name: string;
    parameters: Record<string, unknown>;
    response_id: string | null;
    execution_state:
      'not_recorded' | 'pending' | 'running' | 'completed' | 'failed';
    response_text: string | null;
    attempt_count: number | null;
    input_tokens: number | null;
    output_tokens: number | null;
    total_tokens: number | null;
    latency_ms: number | null;
    metric_availability: Record<
      'input_tokens' | 'output_tokens' | 'total_tokens' | 'latency_ms',
      'recorded' | 'pending' | 'unavailable' | 'not_applicable'
    >;
    error_code: string | null;
    error_message: string | null;
    evaluation_state: 'not_assigned' | 'awaiting_evaluation' | 'evaluated';
    evaluations: {
      submission_id: string;
      rubric_version_id: string;
      rubric_version: number;
      rubric_name: string;
      criteria: {
        key: string;
        label: string;
        weight: number;
        kind: string;
        scale?: { min: number; max: number; step: number } | null;
        options?: { id: string; label: string }[] | null;
      }[];
      scores: {
        criterion_key: string;
        value?: string | number | null;
        selected_option_id?: string;
      }[];
    }[];
  }[];
  page_score_comparison_state:
    'insufficient_scores' | 'not_directly_comparable' | 'comparable';
  scored_column_count: number;
  evaluation_count: number;
  total: number;
  limit: number;
  offset: number;
};

export type RunSummary = {
  dataset_item_count: number;
  models: {
    experiment_model_id: string;
    provider_configuration_id: string | null;
    provider_name: string;
    model_name: string;
  }[];
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
};

export type WorkflowStep = 'create' | 'activate' | 'run';
export type WorkflowOperationStatus = {
  status: 'completed' | 'failed' | 'not_started' | 'outcome_unknown';
  workflow_id: string;
  step: WorkflowStep;
  experiment_id?: string | null;
  resource_id?: string;
};

export type WorkflowHeaders = {
  workflowId: string;
  idempotencyKey: string;
};

export const selectableConfigurations = (items: ProviderConfiguration[]) =>
  items.filter((item) => item.is_active && Boolean(item.model?.trim()));

export async function experimentRequest<T>(
  tenantId: string,
  resource: 'experiments' | 'provider-configurations',
  path = '',
  body?: unknown,
  mutation: 'POST' | 'PATCH' = 'POST',
  workflow?: WorkflowHeaders,
): Promise<T> {
  const method = body === undefined ? 'GET' : mutation;
  const headers = new Headers();
  if (method !== 'GET') {
    headers.set('content-type', 'application/json');
    try {
      headers.set('x-csrf-token', await csrfToken());
    } catch (cause) {
      if (cause instanceof ApiError) {
        cause.code = 'csrf_unavailable';
        throw cause;
      }
      throw new ApiError('network', undefined, 'csrf_unavailable');
    }
  }
  if (workflow) {
    if (workflow.workflowId) headers.set('x-workflow-id', workflow.workflowId);
    headers.set('idempotency-key', workflow.idempotencyKey);
  }
  let response: Response;
  try {
    response = await fetch(
      `/api/experiments/${encodeURIComponent(tenantId)}/${resource}${path}`,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin',
        cache: 'no-store',
      },
    );
  } catch {
    throw new ApiError('network');
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const error = normalizeError(response.status);
    error.code =
      typeof data?.error?.code === 'string' ? data.error.code : undefined;
    error.requestId = response.headers.get('x-request-id') ?? undefined;
    const retryAfter = response.headers.get('retry-after');
    error.retryAfter = retryAfter ? Number(retryAfter) || undefined : undefined;
    throw error;
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError('unknown', response.status, 'response_unreadable');
  }
}

export function lookupExperimentOperation(
  tenantId: string,
  workflowId: string,
  step: WorkflowStep,
  key: string,
): Promise<WorkflowOperationStatus> {
  return experimentRequest<WorkflowOperationStatus>(
    tenantId,
    'experiments',
    `/workflows/${encodeURIComponent(workflowId)}/operations/${step}`,
    undefined,
    'POST',
    { workflowId, idempotencyKey: key },
  );
}

export async function allConfigurations(
  tenantId: string,
): Promise<ProviderConfiguration[]> {
  return selectableConfigurations(await allConfigurationOptions(tenantId));
}

export async function allConfigurationOptions(
  tenantId: string,
): Promise<ProviderConfiguration[]> {
  const items: ProviderConfiguration[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await experimentRequest<ProviderConfiguration[]>(
      tenantId,
      'provider-configurations',
      `?limit=100&offset=${offset}`,
    );
    items.push(...page);
    if (page.length < 100) return items;
  }
}
