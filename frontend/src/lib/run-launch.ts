import {
  experimentRequest,
  type ExperimentRun,
  type WorkflowHeaders,
} from './experiment-api';
import { uuidV7 } from './operation-id';

export type LaunchIdentity = { id: string; experimentId: string };

export function launchStorageKey(
  tenantId: string,
  userId: string,
  experimentId: string,
): string {
  return `evalforge:run-launch:${tenantId}:${userId}:${experimentId}`;
}

export function readLaunch(key: string): LaunchIdentity | null {
  try {
    const keys = [key];
    for (let index = 0; index < localStorage.length; index++) {
      const candidate = localStorage.key(index);
      if (candidate?.startsWith(`${key}:`)) keys.push(candidate);
    }
    keys.sort();
    const value = JSON.parse(
      localStorage.getItem(
        keys.find((candidate) => localStorage.getItem(candidate)) ?? key,
      ) ?? 'null',
    );
    return value &&
      typeof value.id === 'string' &&
      typeof value.experimentId === 'string'
      ? value
      : null;
  } catch {
    return null;
  }
}

export function beginLaunch(
  storageKey: string,
  experimentId: string,
): LaunchIdentity {
  const existing = readLaunch(storageKey);
  if (existing?.experimentId === experimentId) return existing;
  const operation = { id: uuidV7(), experimentId };
  localStorage.setItem(
    `${storageKey}:${operation.id}`,
    JSON.stringify(operation),
  );
  return operation;
}

export function clearLaunch(storageKey: string, id: string): void {
  try {
    localStorage.removeItem(`${storageKey}:${id}`);
    if (JSON.parse(localStorage.getItem(storageKey) ?? 'null')?.id === id)
      localStorage.removeItem(storageKey);
  } catch {
    // Keep the UI recovery state if browser storage is unavailable.
  }
}

export function launchExperimentRun(
  tenantId: string,
  experimentId: string,
  identity: { id: string } | WorkflowHeaders,
): Promise<ExperimentRun> {
  const headers: WorkflowHeaders =
    'workflowId' in identity
      ? identity
      : { workflowId: '', idempotencyKey: identity.id };
  return experimentRequest<ExperimentRun>(
    tenantId,
    'experiments',
    `/${encodeURIComponent(experimentId)}/runs`,
    {},
    'POST',
    headers,
  );
}

export function lookupStandaloneRun(
  tenantId: string,
  experimentId: string,
  id: string,
): Promise<{ status: 'completed' | 'outcome_unknown'; run_id?: string }> {
  return experimentRequest(
    tenantId,
    'experiments',
    `/${encodeURIComponent(experimentId)}/runs/operations/${encodeURIComponent(id)}`,
    undefined,
    'POST',
    { workflowId: '', idempotencyKey: id },
  );
}
