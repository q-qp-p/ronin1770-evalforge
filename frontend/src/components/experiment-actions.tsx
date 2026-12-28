'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import Link from 'next/link';
import { ApiError, errorMessage } from '@/lib/api';
import {
  experimentRequest,
  type Experiment,
  type ExperimentRun,
} from '@/lib/experiment-api';
import {
  beginLaunch,
  clearLaunch,
  launchExperimentRun,
  launchStorageKey,
  lookupStandaloneRun,
  readLaunch,
  type LaunchIdentity,
} from '@/lib/run-launch';

const button =
  'rounded border border-[var(--border)] px-3 py-2 disabled:opacity-50';
const active = (run: ExperimentRun | null) =>
  run?.status === 'pending' || run?.status === 'running';

export function ExperimentActions({
  tenantId,
  userId = '',
  experiment,
  onActivated,
  onRunCreated,
  currentRun,
}: {
  tenantId: string;
  userId?: string;
  experiment: Experiment;
  onActivated: () => void;
  onRunCreated?: (run: ExperimentRun) => void;
  currentRun?: ExperimentRun | null;
}) {
  const [run, setRun] = useState<ExperimentRun | null>(null);
  const [checking, setChecking] = useState(true);
  const [statusKnown, setStatusKnown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activated, setActivated] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [operation, setOperation] = useState<LaunchIdentity | null>(null);
  const [error, setError] = useState('');
  const guard = useRef(false);
  const onRunCreatedRef = useRef(onRunCreated);
  useEffect(() => {
    onRunCreatedRef.current = onRunCreated;
  }, [onRunCreated]);
  const latestId = useRef<string | null>(null);
  const path = `/${encodeURIComponent(experiment.id)}/runs`;
  const savedKey = launchStorageKey(tenantId, userId, experiment.id);

  const reconcile = useCallback(
    async (identity: LaunchIdentity) => {
      setUncertain(true);
      try {
        const result = await lookupStandaloneRun(
          tenantId,
          experiment.id,
          identity.id,
        );
        if (result.status === 'completed' && result.run_id) {
          const value = await experimentRequest<ExperimentRun>(
            tenantId,
            'experiments',
            `${path}/${encodeURIComponent(result.run_id)}`,
          );
          setRun(value);
          setOperation(null);
          clearLaunch(savedKey, identity.id);
          setUncertain(false);
          setError('');
          onRunCreatedRef.current?.(value);
        } else
          setError(
            'Run status is uncertain. Retry the same launch or check again.',
          );
      } catch (cause) {
        setError(
          cause instanceof ApiError &&
            cause.code === 'operation_reconciliation_required'
            ? 'This launch is too old to reconcile automatically. Review run history before starting another run.'
            : 'Run status is uncertain. Check again before starting another run.',
        );
      }
    },
    [tenantId, experiment.id, path, savedKey],
  );

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      let latest: ExperimentRun | null = null;
      let running: ExperimentRun | undefined;
      for (let offset = 0; ; offset += 100) {
        const rows = await experimentRequest<ExperimentRun[]>(
          tenantId,
          'experiments',
          `${path}?limit=100&offset=${offset}`,
        );
        if (offset === 0) latest = rows[0] ?? null;
        running = rows.find((item) => active(item));
        if (running || rows.length < 100) break;
      }
      latestId.current = latest?.id ?? null;
      setRun(running ?? latest);
      setStatusKnown(true);
      return running ?? latest;
    } finally {
      setChecking(false);
    }
  }, [tenantId, path]);

  useEffect(() => {
    const saved = readLaunch(savedKey);
    if (saved?.experimentId === experiment.id)
      queueMicrotask(() => {
        setOperation(saved);
        void reconcile(saved);
      });
  }, [savedKey, experiment.id, reconcile]);

  useEffect(() => {
    queueMicrotask(() => {
      void refresh().catch(() =>
        setError('Run status is unavailable. Reload to check before running.'),
      );
    });
  }, [refresh]);

  useEffect(() => {
    if (currentRun)
      queueMicrotask(() =>
        setRun((existing) =>
          active(existing) && existing?.id !== currentRun.id
            ? existing
            : currentRun,
        ),
      );
  }, [currentRun]);

  useEffect(() => {
    // Standalone callers retain status monitoring; the Runs UI owns polling when present.
    if (onRunCreated || !active(run)) return;
    let pending = false;
    const timer = window.setInterval(() => {
      if (document.hidden || pending) return;
      pending = true;
      void experimentRequest<ExperimentRun>(
        tenantId,
        'experiments',
        `${path}/${encodeURIComponent(run!.id)}`,
      )
        .then(setRun)
        .catch(() =>
          setError(
            'Run status is unavailable. Reload to check before running.',
          ),
        )
        .finally(() => {
          pending = false;
        });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [tenantId, path, run, onRunCreated]);

  async function activate() {
    if (guard.current || experiment.status !== 'draft' || activated) return;
    guard.current = true;
    setBusy(true);
    setError('');
    try {
      await experimentRequest<Experiment>(
        tenantId,
        'experiments',
        `/${encodeURIComponent(experiment.id)}`,
        { status: 'active' },
        'PATCH',
      );
      setActivated(true);
      onActivated();
    } catch (cause) {
      setError(errorMessage(cause));
      if (
        cause instanceof ApiError &&
        (cause.kind === 'network' || cause.kind === 'server')
      ) {
        try {
          const current = await experimentRequest<Experiment>(
            tenantId,
            'experiments',
            `/${encodeURIComponent(experiment.id)}`,
          );
          if (current.status === 'active') {
            setActivated(true);
            setError('');
            onActivated();
          }
        } catch {
          setActivated(true);
          setError(
            'Activation outcome is unknown. Reload the experiment before trying again.',
          );
        }
      }
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }

  async function trigger(retry = false) {
    if (
      guard.current ||
      busy ||
      checking ||
      !statusKnown ||
      (uncertain && !retry) ||
      active(run) ||
      experiment.status !== 'active'
    )
      return;
    guard.current = true;
    setBusy(true);
    setConfirming(false);
    setError('');
    let identity: LaunchIdentity | null = null;
    try {
      identity =
        retry && operation ? operation : beginLaunch(savedKey, experiment.id);
      setOperation(identity);
      const created = await launchExperimentRun(
        tenantId,
        experiment.id,
        identity,
      );
      latestId.current = created.id;
      setRun(created);
      clearLaunch(savedKey, identity.id);
      setOperation(null);
      setUncertain(false);
      onRunCreated?.(created);
    } catch (cause) {
      const ambiguous =
        cause instanceof ApiError &&
        (cause.kind === 'network' || cause.kind === 'server');
      if (ambiguous) {
        setUncertain(true);
        const saved = identity ?? readLaunch(savedKey);
        if (saved) void reconcile(saved);
      } else {
        if (identity) clearLaunch(savedKey, identity.id);
        setOperation(null);
        setUncertain(false);
      }
      setError(
        ambiguous
          ? 'The request outcome is unknown. Check the run status or reload before trying again.'
          : cause instanceof ApiError && cause.code === 'experiment_run_active'
            ? 'An execution is already pending or running.'
            : cause instanceof ApiError &&
                cause.code === 'experiment_run_too_soon'
              ? 'Wait five seconds between runs.'
              : errorMessage(cause),
      );
      if (!ambiguous) await refresh().catch(() => setUncertain(true));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          className={button}
          disabled={busy || activated || experiment.status !== 'draft'}
          onClick={() => void activate()}
        >
          Activate
        </button>
        <Dialog.Root open={confirming} onOpenChange={setConfirming}>
          <Dialog.Trigger asChild>
            <button
              className={button}
              disabled={
                busy ||
                checking ||
                !statusKnown ||
                uncertain ||
                active(run) ||
                experiment.status !== 'active'
              }
            >
              Run Experiment
            </button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(90vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded bg-[var(--panel)] p-6 shadow-xl">
              <Dialog.Title className="text-lg font-semibold">
                Run {experiment.name}?
              </Dialog.Title>
              <Dialog.Description>
                Dataset: {experiment.dataset_name}. Models:{' '}
                {experiment.models
                  .map((model) => model.model_name)
                  .join(', ') || 'Unavailable'}
                . This run may incur provider usage costs.
              </Dialog.Description>
              <div className="mt-4 flex gap-2">
                <Dialog.Close className={button}>Cancel</Dialog.Close>
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => void trigger()}
                >
                  Confirm run
                </button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        {busy && <span role="status">Starting run…</span>}
      </div>
      {run && (
        <p>
          Run:{' '}
          <Link
            className="underline"
            href={`/t/${encodeURIComponent(tenantId)}/experiments/${encodeURIComponent(experiment.id)}/runs/${encodeURIComponent(run.id)}`}
          >
            {run.id}
          </Link>{' '}
          · {run.status}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {uncertain && operation && (
        <div className="flex gap-3">
          <button
            className="underline"
            disabled={busy}
            onClick={() => void reconcile(operation)}
          >
            Check run status
          </button>
          <button
            className="underline"
            disabled={busy}
            onClick={() => void trigger(true)}
          >
            Retry same launch
          </button>
        </div>
      )}
    </div>
  );
}
