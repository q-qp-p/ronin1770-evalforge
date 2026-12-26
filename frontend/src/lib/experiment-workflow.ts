import { ApiError, errorMessage } from './api';
import {
  experimentRequest,
  lookupExperimentOperation,
  type Experiment,
  type ExperimentRun,
  type WorkflowStep,
} from './experiment-api';

export type CreatePayload = {
  name: string;
  description: string | null;
  dataset_id: string;
  provider_configuration_ids: string[];
};

export type ExperimentWorkflow = {
  id: string;
  mode: 'save' | 'save-run';
  phase: WorkflowStep | 'complete';
  keys: Record<WorkflowStep, string>;
  payload: CreatePayload;
  experimentId?: string;
  runId?: string;
  uncertain: boolean;
  failed: boolean;
};

export class WorkflowPause extends Error {}

function uuidV7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const timestamp = Date.now();
  for (let index = 0; index < 6; index += 1)
    bytes[index] = Math.floor(timestamp / 2 ** (40 - index * 8)) & 0xff;
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newExperimentWorkflow(
  mode: ExperimentWorkflow['mode'],
  payload: CreatePayload,
): ExperimentWorkflow {
  const id = uuidV7();
  return {
    id,
    mode,
    phase: 'create',
    keys: {
      create: `${id}:create`,
      activate: `${id}:activate`,
      run: `${id}:run`,
    },
    payload,
    uncertain: false,
    failed: false,
  };
}

export function storageKey(tenantId: string, userId: string): string {
  return `evalforge:experiment-workflow:${tenantId}:${userId}`;
}

export function readExperimentWorkflow(key: string): ExperimentWorkflow | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as ExperimentWorkflow;
    if (
      typeof value.id !== 'string' ||
      !['save', 'save-run'].includes(value.mode) ||
      !['create', 'activate', 'run', 'complete'].includes(value.phase) ||
      typeof value.keys?.create !== 'string' ||
      typeof value.keys?.activate !== 'string' ||
      typeof value.keys?.run !== 'string' ||
      typeof value.payload?.name !== 'string' ||
      typeof value.payload?.dataset_id !== 'string' ||
      !Array.isArray(value.payload?.provider_configuration_ids)
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

export function writeExperimentWorkflow(
  key: string,
  workflow: ExperimentWorkflow,
): void {
  localStorage.setItem(key, JSON.stringify(workflow));
}

export function clearExperimentWorkflow(key: string): void {
  localStorage.removeItem(key);
}

export function renewFailedStep(
  workflow: ExperimentWorkflow,
  payload?: CreatePayload,
): ExperimentWorkflow {
  if (!workflow.failed || workflow.phase === 'complete') return workflow;
  const step = workflow.phase;
  return {
    ...workflow,
    keys: {
      ...workflow.keys,
      [step]: `${workflow.id}:${step}:${crypto.randomUUID()}`,
    },
    payload: step === 'create' && payload ? payload : workflow.payload,
    failed: false,
    uncertain: false,
  };
}

function ambiguous(cause: unknown): boolean {
  return (
    cause instanceof ApiError &&
    cause.code !== 'csrf_unavailable' &&
    (cause.kind === 'network' ||
      cause.kind === 'server' ||
      cause.code === 'response_unreadable' ||
      cause.code === 'operation_in_progress')
  );
}

function failureMessage(cause: unknown, step: WorkflowStep): string {
  if (cause instanceof ApiError) {
    if (cause.code === 'experiment_name_conflict')
      return 'An experiment already uses this name. Change the name and retry Save.';
    if (cause.code === 'experiment_dataset_empty')
      return 'The experiment was saved as a draft. Add at least one dataset item, then retry activation.';
    if (cause.code === 'experiment_dataset_unavailable')
      return step === 'create'
        ? 'The selected dataset is unavailable. Choose an active dataset and retry Save.'
        : 'The experiment was saved. Its dataset is unavailable; restore it before retrying.';
    if (
      cause.code === 'provider_configuration_ineligible' ||
      cause.code === 'provider_environment_unavailable'
    )
      return step === 'create'
        ? 'A selected provider configuration is unavailable. Choose an active configuration and retry Save.'
        : 'The experiment was saved. A provider configuration is unavailable; resolve it before retrying.';
    if (cause.code === 'workflow_reconciliation_required')
      return 'This workflow cannot be reconciled automatically. Open the saved experiment and resolve its state before starting another operation.';
    if (cause.code === 'experiment_run_active')
      return 'The experiment is active, but another run is still pending or running.';
    if (cause.code === 'experiment_run_too_soon')
      return 'The experiment is active. Wait five seconds before retrying the run.';
  }
  return `${step === 'create' ? 'Save' : step === 'activate' ? 'Activation' : 'Run trigger'} failed. ${errorMessage(cause)}`;
}

export async function advanceExperimentWorkflow(
  tenantId: string,
  initial: ExperimentWorkflow,
  persist: (workflow: ExperimentWorkflow) => void,
): Promise<ExperimentWorkflow> {
  let current = initial;
  const update = (changes: Partial<ExperimentWorkflow>) => {
    current = { ...current, ...changes };
    persist(current);
  };
  while (current.phase !== 'complete') {
    const step = current.phase;
    if (current.uncertain) {
      let lookup;
      try {
        lookup = await lookupExperimentOperation(
          tenantId,
          current.id,
          step,
          current.keys[step],
        );
      } catch (cause) {
        if (
          cause instanceof ApiError &&
          cause.code === 'workflow_reconciliation_required'
        )
          throw new WorkflowPause(failureMessage(cause, step));
        throw new WorkflowPause(
          'The previous request outcome is still unknown. Check its status before retrying.',
        );
      }
      if (lookup.status === 'completed' && lookup.resource_id) {
        if (step === 'create')
          update({
            experimentId: lookup.resource_id,
            phase: current.mode === 'save' ? 'complete' : 'activate',
            uncertain: false,
          });
        else if (step === 'activate')
          update({ phase: 'run', uncertain: false });
        else
          update({
            runId: lookup.resource_id,
            phase: 'complete',
            uncertain: false,
          });
        continue;
      }
      if (lookup.status === 'failed') {
        update({ uncertain: false, failed: true });
        throw new WorkflowPause(
          `${step === 'run' ? 'Run trigger' : step === 'activate' ? 'Activation' : 'Save'} failed. Review the saved resource, then retry this step.`,
        );
      }
      if (lookup.status === 'outcome_unknown') {
        update({ uncertain: false });
        throw new WorkflowPause(
          'No committed operation was found. Retry with the same operation key.',
        );
      }
      update({ uncertain: false });
      throw new WorkflowPause(
        'No completed operation was found. Retry with the same operation key.',
      );
    }
    try {
      const headers = {
        workflowId: current.id,
        idempotencyKey: current.keys[step],
      };
      if (step === 'create') {
        const created = await experimentRequest<Experiment>(
          tenantId,
          'experiments',
          '',
          current.payload,
          'POST',
          headers,
        );
        update({
          experimentId: created.id,
          phase: current.mode === 'save' ? 'complete' : 'activate',
        });
      } else if (step === 'activate') {
        if (!current.experimentId)
          throw new WorkflowPause(
            'The saved experiment ID is missing. Check the workflow status.',
          );
        await experimentRequest<Experiment>(
          tenantId,
          'experiments',
          `/${encodeURIComponent(current.experimentId)}`,
          { status: 'active' },
          'PATCH',
          headers,
        );
        update({ phase: 'run' });
      } else {
        if (!current.experimentId)
          throw new WorkflowPause(
            'The saved experiment ID is missing. Check the workflow status.',
          );
        const run = await experimentRequest<ExperimentRun>(
          tenantId,
          'experiments',
          `/${encodeURIComponent(current.experimentId)}/runs`,
          {},
          'POST',
          headers,
        );
        update({ runId: run.id, phase: 'complete' });
      }
    } catch (cause) {
      if (cause instanceof WorkflowPause) throw cause;
      if (cause instanceof ApiError && cause.code === 'csrf_unavailable')
        throw new WorkflowPause(
          'The authenticated request could not be prepared. Retry with the same operation key.',
        );
      if (
        cause instanceof ApiError &&
        cause.code === 'workflow_reconciliation_required'
      ) {
        update({ uncertain: true });
        throw new WorkflowPause(failureMessage(cause, step));
      }
      if (ambiguous(cause)) {
        update({ uncertain: true });
        continue;
      }
      update({ failed: true });
      throw new WorkflowPause(failureMessage(cause, step));
    }
  }
  return current;
}
