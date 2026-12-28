'use client';

import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { ExperimentActions } from '@/components/experiment-actions';
import { ExperimentRuns } from '@/components/experiment-runs';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, type ApiError } from '@/lib/api';
import { datasetRequest, type Dataset } from '@/lib/dataset-api';
import {
  allConfigurationOptions,
  experimentRequest,
  type Experiment,
  type ProviderConfiguration,
  type ExperimentRun,
} from '@/lib/experiment-api';
import {
  advanceExperimentWorkflow,
  clearExperimentWorkflow,
  newExperimentWorkflow,
  readExperimentWorkflow,
  renewFailedStep,
  storageKey,
  writeExperimentWorkflow,
  type CreatePayload,
  type ExperimentWorkflow,
} from '@/lib/experiment-workflow';

const LIMIT = 25;
const STEPS = ['Details', 'Dataset', 'Models', 'Review'] as const;
const input =
  'block w-full rounded border border-[var(--border)] bg-[var(--panel)] p-2';
const button =
  'rounded border border-[var(--border)] px-3 py-2 disabled:opacity-50';

async function activeDatasets(tenantId: string): Promise<Dataset[]> {
  const items: Dataset[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await datasetRequest<Dataset[]>(
      tenantId,
      `?status=active&limit=100&offset=${offset}`,
    );
    items.push(...page);
    if (page.length < 100) return items;
  }
}

function message(cause: unknown): string {
  const error = cause as ApiError;
  if (
    error?.code === 'provider_configuration_ineligible' ||
    error?.code === 'provider_configuration_not_found'
  )
    return 'A selected provider configuration is no longer available. Reload the options and try again.';
  if (error?.code === 'provider_environment_unavailable')
    return 'A selected provider is unavailable. Try another configuration.';
  return errorMessage(cause);
}

export function ExperimentApp({
  tenantId,
  userId,
  parts,
  canManage = true,
}: {
  tenantId: string;
  userId: string;
  parts: string[];
  canManage?: boolean;
}) {
  const router = useRouter();
  const id = parts[0];
  const base = `/t/${encodeURIComponent(tenantId)}/experiments`;
  const savedWorkflowKey = storageKey(tenantId, userId);
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [configurations, setConfigurations] = useState<ProviderConfiguration[]>(
    [],
  );
  const [offset, setOffset] = useState(0);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [datasetId, setDatasetId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [datasetSearch, setDatasetSearch] = useState('');
  const [datasetHasItems, setDatasetHasItems] = useState<boolean | null>(null);
  const [checkingDataset, setCheckingDataset] = useState(false);
  const [datasetCheckError, setDatasetCheckError] = useState('');
  const [datasetCheckVersion, setDatasetCheckVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState('');
  const [currentRun, setCurrentRun] = useState<ExperimentRun | null>(null);
  const [workflow, setWorkflow] = useState<ExperimentWorkflow | null>(null);
  const [runConfirming, setRunConfirming] = useState(false);
  const wizardFormRef = useRef<HTMLFormElement>(null);
  const saveRunButtonRef = useRef<HTMLButtonElement>(null);
  const wizardConfirmed = useRef(false);
  const workflowRef = useRef<ExperimentWorkflow | null>(null);
  const submitGuard = useRef(false);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const validationRef = useRef<HTMLParagraphElement>(null);
  const apiErrorRef = useRef<HTMLParagraphElement>(null);
  const hasUnsavedChanges =
    id === 'new' &&
    !savedConfirmed &&
    !workflow?.experimentId &&
    Boolean(name.trim() || description.trim() || datasetId || selected.length);
  const onRunState = useCallback(
    (value: ExperimentRun) => setCurrentRun(value),
    [],
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      setExperiments(
        await experimentRequest<Experiment[]>(
          tenantId,
          'experiments',
          `?limit=${LIMIT}&offset=${offset}`,
        ),
      );
      setError('');
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLoading(false);
    }
  }, [tenantId, offset]);

  const loadDetail = useCallback(async () => {
    if (!id || id === 'new') return;
    setLoading(true);
    try {
      setExperiment(
        await experimentRequest<Experiment>(
          tenantId,
          'experiments',
          `/${encodeURIComponent(id)}`,
        ),
      );
      setError('');
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLoading(false);
    }
  }, [tenantId, id]);

  const loadOptions = useCallback(async () => {
    setLoading(true);
    try {
      const [datasetList, configurationList] = await Promise.all([
        activeDatasets(tenantId),
        allConfigurationOptions(tenantId),
      ]);
      setDatasets(datasetList);
      setConfigurations(configurationList);
      setError('');
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    queueMicrotask(() => {
      if (!id) void loadList();
      else if (id === 'new') void loadOptions();
      else void loadDetail();
    });
  }, [id, loadList, loadDetail, loadOptions]);

  useEffect(() => {
    if (id === 'new' && !loading) stepHeadingRef.current?.focus();
  }, [id, step, loading]);

  useEffect(() => {
    if (validation) validationRef.current?.focus();
  }, [validation, step]);

  useEffect(() => {
    if (error) apiErrorRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (id !== 'new' || !datasetId) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setCheckingDataset(true);
        setDatasetHasItems(null);
        setDatasetCheckError('');
      }
    });
    void datasetRequest<unknown[]>(
      tenantId,
      `/${encodeURIComponent(datasetId)}/items?limit=1&offset=0`,
    )
      .then((items) => {
        if (!cancelled) setDatasetHasItems(items.length > 0);
      })
      .catch(() => {
        if (!cancelled)
          setDatasetCheckError(
            'Dataset item availability could not be checked.',
          );
      })
      .finally(() => {
        if (!cancelled) setCheckingDataset(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, tenantId, datasetId, datasetCheckVersion]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const linkClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const target = event.target;
      const link =
        target instanceof Element
          ? (target.closest('a[href]') as HTMLAnchorElement | null)
          : null;
      if (
        !link ||
        link.target === '_blank' ||
        link.href === window.location.href
      )
        return;
      if (
        !window.confirm('Leave this experiment? Unsaved changes will be lost.')
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', linkClick, true);
    window.history.pushState(
      { evalforgeExperimentWizardGuard: true },
      '',
      window.location.href,
    );
    const backNavigation = () => {
      if (
        window.confirm('Leave this experiment? Unsaved changes will be lost.')
      ) {
        window.removeEventListener('popstate', backNavigation);
        window.history.back();
      } else {
        window.history.pushState(
          { evalforgeExperimentWizardGuard: true },
          '',
          window.location.href,
        );
      }
    };
    window.addEventListener('popstate', backNavigation);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', linkClick, true);
      window.removeEventListener('popstate', backNavigation);
    };
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (id !== 'new') return;
    const saved = readExperimentWorkflow(savedWorkflowKey);
    if (!saved) return;
    queueMicrotask(() => {
      workflowRef.current = saved;
      setWorkflow(saved);
      setName(saved.payload.name);
      setDescription(saved.payload.description ?? '');
      setDatasetId(saved.payload.dataset_id);
      setSelected(saved.payload.provider_configuration_ids);
      setStep(3);
    });
  }, [id, savedWorkflowKey]);

  function payload(): CreatePayload {
    return {
      name: name.trim(),
      description: description.trim() || null,
      dataset_id: datasetId,
      provider_configuration_ids: selected,
    };
  }

  function stepError(index: number): string {
    if (index === 0) {
      if (!name.trim()) return 'Enter an experiment name.';
      if (name.trim().length > 255)
        return 'Name must be 255 characters or fewer.';
      if (description.trim().length > 2000)
        return 'Description must be 2,000 characters or fewer.';
    }
    if (index === 1) {
      if (!datasetId) return 'Select a dataset.';
      if (!datasets.some((item) => item.id === datasetId))
        return 'The selected dataset is no longer active. Choose another dataset.';
    }
    if (index === 2) {
      if (selected.length === 0)
        return 'Select at least one model configuration.';
      if (
        selected.some((selectedId) => {
          const item = configurations.find(
            (configuration) => configuration.id === selectedId,
          );
          return !item || !item.is_active || !item.model?.trim();
        })
      )
        return 'A selected model configuration is unavailable. Choose an active configuration.';
    }
    return '';
  }

  function goToStep(next: number) {
    if (next > step) {
      const issue = stepError(step);
      if (issue) {
        setValidation(issue);
        return;
      }
    }
    setValidation('');
    setStep(next);
  }

  function validateAll(): boolean {
    for (let index = 0; index < 3; index += 1) {
      const issue = stepError(index);
      if (issue) {
        setStep(index);
        setValidation(issue);
        return false;
      }
    }
    return true;
  }

  function persistWorkflow(next: ExperimentWorkflow) {
    writeExperimentWorkflow(savedWorkflowKey, next);
    workflowRef.current = next;
    setWorkflow(next);
  }

  async function continueWorkflow(next: ExperimentWorkflow) {
    if (submitGuard.current) return;
    submitGuard.current = true;
    setBusy(true);
    setError('');
    setValidation('');
    try {
      const completed = await advanceExperimentWorkflow(
        tenantId,
        next,
        persistWorkflow,
      );
      if (!completed.experimentId)
        throw new Error('The experiment ID could not be recovered.');
      if (completed.mode === 'save-run' && !completed.runId)
        throw new Error('The run ID could not be recovered.');
      setSavedConfirmed(true);
      clearExperimentWorkflow(savedWorkflowKey);
      workflowRef.current = null;
      setWorkflow(null);
      router.push(
        completed.runId
          ? `${base}/${completed.experimentId}/runs/${completed.runId}`
          : `${base}/${completed.experimentId}`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : message(cause));
    } finally {
      submitGuard.current = false;
      setBusy(false);
    }
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitGuard.current || workflowRef.current) return;
    const pending = readExperimentWorkflow(savedWorkflowKey);
    if (pending) {
      workflowRef.current = pending;
      setWorkflow(pending);
      setError(
        'An earlier creation is pending. Continue that workflow before starting another.',
      );
      return;
    }
    if (!validateAll()) return;
    const submitter = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null;
    const mode = submitter?.value === 'save-run' ? 'save-run' : 'save';
    if (mode === 'save-run' && datasetHasItems !== true) {
      setValidation(
        checkingDataset
          ? 'Wait for the dataset item check before starting a run.'
          : 'Save & Run requires at least one dataset item. Save the draft or add an item first.',
      );
      return;
    }
    if (mode === 'save-run' && !wizardConfirmed.current) {
      setRunConfirming(true);
      return;
    }
    wizardConfirmed.current = false;
    try {
      const started = newExperimentWorkflow(mode, payload());
      persistWorkflow(started);
      await continueWorkflow(started);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : message(cause));
    }
  }

  async function resumeWorkflow() {
    const saved = workflowRef.current;
    if (!saved || submitGuard.current) return;
    let next = saved;
    if (saved.failed) {
      if (saved.phase === 'create' && !validateAll()) return;
      next = renewFailedStep(
        saved,
        saved.phase === 'create' ? payload() : undefined,
      );
      try {
        persistWorkflow(next);
      } catch {
        setError(
          'Browser storage is unavailable. The workflow cannot be resumed safely.',
        );
        return;
      }
    }
    await continueWorkflow(next);
  }

  const formLocked =
    busy ||
    (workflow !== null &&
      (workflow.phase !== 'create' || workflow.uncertain || !workflow.failed));

  return (
    <section className="space-y-5">
      {id && (
        <Link className="underline" href={base}>
          Back to experiments
        </Link>
      )}
      {loading && <p role="status">Loading experiments…</p>}
      {error && (
        <p ref={apiErrorRef} role="alert" tabIndex={-1}>
          {error}
        </p>
      )}
      {!id && !loading && (
        <>
          {canManage && (
            <Link className={button} href={`${base}/new`}>
              Create Experiment
            </Link>
          )}
          {experiments.length === 0 && !error ? (
            <p>No experiments yet.</p>
          ) : (
            <ul className="space-y-3">
              {experiments.map((item) => (
                <li key={item.id} className="panel p-4">
                  <Link
                    className="font-semibold underline"
                    href={`${base}/${item.id}`}
                  >
                    {item.name}
                  </Link>
                  <p>
                    Dataset: {item.dataset_name} · Status: {item.status} ·
                    Created: {new Date(item.created_at).toLocaleDateString()}
                  </p>
                  <p>
                    Models:{' '}
                    {item.models
                      .map((model) => `${model.provider} ${model.model_name}`)
                      .join(', ') || 'None'}
                  </p>
                  <Link
                    className="inline-block underline"
                    href={`${base}/${item.id}/runs`}
                  >
                    View Runs
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-3">
            <button
              className={button}
              disabled={offset === 0}
              onClick={() => setOffset(Math.max(0, offset - LIMIT))}
            >
              Previous
            </button>
            <button
              className={button}
              disabled={experiments.length < LIMIT}
              onClick={() => setOffset(offset + LIMIT)}
            >
              Next
            </button>
          </div>
        </>
      )}
      {id === 'new' && workflow && (
        <div className="panel max-w-xl space-y-3 p-4" role="status">
          <h2 className="font-semibold">
            {workflow.experimentId
              ? workflow.phase === 'run'
                ? workflow.failed
                  ? 'Experiment active; run not started'
                  : 'Experiment active; run pending'
                : 'Experiment saved'
              : 'Creation pending'}
          </h2>
          {workflow.experimentId && (
            <p>
              Saved experiment:{' '}
              <Link
                className="underline"
                href={`${base}/${workflow.experimentId}`}
              >
                {workflow.experimentId}
              </Link>
            </p>
          )}
          <p>
            {workflow.uncertain
              ? 'The last request outcome is unknown. Check its operation record before retrying.'
              : workflow.failed
                ? 'The last step failed. Resolve the issue, then retry only that step.'
                : `Next step: ${workflow.phase}.`}
          </p>
          <button
            className={button}
            type="button"
            disabled={busy}
            onClick={() => void resumeWorkflow()}
          >
            {workflow.uncertain
              ? 'Check operation status'
              : workflow.failed
                ? `Retry ${workflow.phase}`
                : workflow.mode === 'save'
                  ? 'Continue Save'
                  : 'Continue Save & Run'}
          </button>
        </div>
      )}
      {id === 'new' && !loading && (
        <form
          ref={wizardFormRef}
          onSubmit={create}
          noValidate
          className="max-w-2xl space-y-5"
        >
          <nav aria-label="Experiment creation steps">
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {STEPS.map((label, index) => (
                <li key={label}>
                  <button
                    type="button"
                    className={`${button} w-full text-left ${index === step ? 'border-[var(--accent)] font-semibold' : ''}`}
                    aria-current={index === step ? 'step' : undefined}
                    disabled={busy || index > step}
                    onClick={() => goToStep(index)}
                  >
                    {index + 1}. {label}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <h2
            ref={stepHeadingRef}
            tabIndex={-1}
            className="text-xl font-semibold"
          >
            {STEPS[step]}
          </h2>
          {step === 0 && (
            <div className="space-y-4">
              <label className="block">
                Experiment name <span aria-hidden="true">*</span>
                <input
                  className={input}
                  maxLength={255}
                  disabled={formLocked}
                  aria-required="true"
                  aria-invalid={Boolean(validation && !name.trim())}
                  aria-describedby={
                    validation ? 'wizard-details-error' : undefined
                  }
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setValidation('');
                  }}
                />
              </label>
              <label className="block">
                Description <span className="muted">(optional)</span>
                <textarea
                  className={input}
                  maxLength={2000}
                  disabled={formLocked}
                  value={description}
                  onChange={(event) => {
                    setDescription(event.target.value);
                    setValidation('');
                  }}
                />
              </label>
              {validation && (
                <p
                  id="wizard-details-error"
                  ref={validationRef}
                  role="alert"
                  tabIndex={-1}
                >
                  {validation}
                </p>
              )}
            </div>
          )}
          {step === 1 && (
            <div className="space-y-4">
              <p>
                Choose an active dataset. You can save a draft with zero items,
                but a run needs at least one item.
              </p>
              <label className="block">
                Search datasets
                <input
                  type="search"
                  className={input}
                  value={datasetSearch}
                  onChange={(event) => setDatasetSearch(event.target.value)}
                  placeholder="Search by dataset name"
                />
              </label>
              {datasets.length === 0 && (
                <p role="status">
                  No active datasets are available.{' '}
                  <Link
                    className="underline"
                    href={`/t/${encodeURIComponent(tenantId)}/datasets/new`}
                  >
                    Create a dataset
                  </Link>
                </p>
              )}
              <fieldset
                className="max-h-72 space-y-2 overflow-y-auto"
                aria-describedby={
                  validation ? 'wizard-dataset-error' : undefined
                }
              >
                <legend className="font-semibold">Active datasets</legend>
                {datasets
                  .filter((item) =>
                    item.name
                      .toLowerCase()
                      .includes(datasetSearch.trim().toLowerCase()),
                  )
                  .map((item) => (
                    <label
                      key={item.id}
                      className="panel flex cursor-pointer items-start gap-3 p-3"
                    >
                      <input
                        type="radio"
                        name="dataset"
                        value={item.id}
                        checked={datasetId === item.id}
                        disabled={formLocked}
                        onChange={() => {
                          setDatasetId(item.id);
                          setValidation('');
                        }}
                      />
                      <span>
                        <strong>{item.name}</strong>
                        <span className="muted block text-sm">
                          Active dataset
                        </span>
                      </span>
                    </label>
                  ))}
              </fieldset>
              {datasets.length > 0 &&
                !datasets.some((item) =>
                  item.name
                    .toLowerCase()
                    .includes(datasetSearch.trim().toLowerCase()),
                ) && <p role="status">No datasets match this search.</p>}
              {datasetId && !datasets.some((item) => item.id === datasetId) && (
                <p role="alert">
                  The previously selected dataset is no longer active. Choose
                  another dataset.
                </p>
              )}
              {datasetId && datasets.some((item) => item.id === datasetId) && (
                <p role="status">
                  {checkingDataset
                    ? 'Checking dataset items…'
                    : datasetCheckError ||
                      (datasetHasItems === null
                        ? 'Dataset item availability is unknown.'
                        : datasetHasItems
                          ? 'Dataset has at least one item.'
                          : 'Dataset has no items yet.')}
                </p>
              )}
              {validation && (
                <p
                  id="wizard-dataset-error"
                  ref={validationRef}
                  role="alert"
                  tabIndex={-1}
                >
                  {validation}
                </p>
              )}
            </div>
          )}
          {step === 2 && (
            <div className="space-y-3">
              <p>Select one or more active provider configurations.</p>
              <fieldset
                className="space-y-2"
                aria-describedby={
                  validation ? 'wizard-models-error' : undefined
                }
              >
                <legend className="font-semibold">Model configurations</legend>
                {configurations.length === 0 && (
                  <p role="status">No provider configurations are available.</p>
                )}
                {configurations.map((item) => {
                  const eligible =
                    item.is_active && Boolean(item.model?.trim());
                  return (
                    <label
                      key={item.id}
                      className="panel flex items-start gap-3 p-3"
                    >
                      <input
                        type="checkbox"
                        disabled={formLocked || !eligible}
                        checked={selected.includes(item.id)}
                        onChange={(event) => {
                          setSelected((current) =>
                            event.target.checked
                              ? [...current, item.id]
                              : current.filter((id) => id !== item.id),
                          );
                          setValidation('');
                        }}
                      />
                      <span>
                        <strong>
                          {item.provider} · {item.name}
                        </strong>
                        <span className="muted block text-sm">
                          {item.model || 'No model assigned'}
                          {eligible
                            ? ''
                            : ' · Unavailable: inactive or missing model'}
                        </span>
                      </span>
                    </label>
                  );
                })}
                {selected
                  .filter(
                    (selectedId) =>
                      !configurations.some(
                        (item) =>
                          item.id === selectedId &&
                          item.is_active &&
                          item.model?.trim(),
                      ),
                  )
                  .map((selectedId) => (
                    <p key={selectedId} role="alert">
                      Selected configuration {selectedId} is unavailable.
                      {!formLocked && (
                        <button
                          className="ml-2 underline"
                          type="button"
                          onClick={() =>
                            setSelected((current) =>
                              current.filter((item) => item !== selectedId),
                            )
                          }
                        >
                          Remove
                        </button>
                      )}
                    </p>
                  ))}
              </fieldset>
              {validation && (
                <p
                  id="wizard-models-error"
                  ref={validationRef}
                  role="alert"
                  tabIndex={-1}
                >
                  {validation}
                </p>
              )}
            </div>
          )}
          {step === 3 && (
            <div className="space-y-4">
              <div className="panel p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">Details</h3>
                  <button
                    type="button"
                    className="underline"
                    disabled={formLocked}
                    onClick={() => goToStep(0)}
                  >
                    Edit
                  </button>
                </div>
                <p>{name.trim() || 'No name entered'}</p>
                {description.trim() && (
                  <p className="muted">{description.trim()}</p>
                )}
              </div>
              <div className="panel p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">Dataset</h3>
                  <button
                    type="button"
                    className="underline"
                    disabled={formLocked}
                    onClick={() => goToStep(1)}
                  >
                    Edit
                  </button>
                </div>
                <p>
                  {datasets.find((item) => item.id === datasetId)?.name ??
                    'Unavailable dataset'}
                </p>
                <p className="muted">
                  {checkingDataset
                    ? 'Checking items…'
                    : datasetCheckError ||
                      (datasetHasItems === null
                        ? 'Item availability unknown'
                        : datasetHasItems
                          ? 'At least one item available'
                          : 'No items available')}
                </p>
              </div>
              <div className="panel p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">Models</h3>
                  <button
                    type="button"
                    className="underline"
                    disabled={formLocked}
                    onClick={() => goToStep(2)}
                  >
                    Edit
                  </button>
                </div>
                <ul className="list-disc pl-5">
                  {selected.map((selectedId) => {
                    const item = configurations.find(
                      (configuration) => configuration.id === selectedId,
                    );
                    return (
                      <li key={selectedId}>
                        {item
                          ? `${item.provider} · ${item.name} · ${item.model ?? 'No model'}`
                          : `Unavailable configuration ${selectedId}`}
                      </li>
                    );
                  })}
                </ul>
              </div>
              <p className="muted">
                Save creates a draft. Save &amp; Run activates it, validates the
                dataset and models again, and starts a run.
              </p>
              <button
                type="button"
                className="underline"
                disabled={busy}
                onClick={() => void loadOptions()}
              >
                Refresh dataset and model choices
              </button>
              {datasetHasItems === false && (
                <p role="status">
                  Add a dataset item before using Save &amp; Run. Save draft is
                  available.
                  <button
                    type="button"
                    className="ml-2 underline"
                    onClick={() =>
                      setDatasetCheckVersion((version) => version + 1)
                    }
                  >
                    Refresh item check
                  </button>
                </p>
              )}
              {datasetCheckError && (
                <p role="alert">
                  Dataset eligibility could not be checked. Retry the check
                  before Save &amp; Run.
                  <button
                    type="button"
                    className="ml-2 underline"
                    onClick={() =>
                      setDatasetCheckVersion((version) => version + 1)
                    }
                  >
                    Retry check
                  </button>
                </p>
              )}
              {validation && (
                <p ref={validationRef} role="alert" tabIndex={-1}>
                  {validation}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-3 border-t border-[var(--border)] pt-4">
            {step > 0 && (
              <button
                className={button}
                type="button"
                disabled={busy}
                onClick={() => goToStep(step - 1)}
              >
                Back
              </button>
            )}
            {step < 3 && (
              <button
                className={button}
                type="button"
                disabled={busy}
                onClick={() => goToStep(step + 1)}
              >
                Next
              </button>
            )}
            {step === 3 && !workflow && (
              <>
                <button
                  className={button}
                  type="submit"
                  value="save"
                  disabled={busy}
                >
                  Save draft
                </button>
                <button
                  ref={saveRunButtonRef}
                  className={button}
                  type="submit"
                  value="save-run"
                  disabled={busy || checkingDataset || datasetHasItems !== true}
                >
                  Save &amp; Run
                </button>
              </>
            )}
          </div>
        </form>
      )}
      <Dialog.Root open={runConfirming} onOpenChange={setRunConfirming}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[min(90vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded bg-[var(--panel)] p-6 shadow-xl">
            <Dialog.Title className="text-lg font-semibold">
              Save and run {name}?
            </Dialog.Title>
            <Dialog.Description>
              Dataset:{' '}
              {datasets.find((item) => item.id === datasetId)?.name ??
                'Selected dataset'}
              . Models: {selected.length}. This run may incur provider usage
              costs.
            </Dialog.Description>
            <div className="mt-4 flex gap-2">
              <Dialog.Close className={button}>Cancel</Dialog.Close>
              <button
                className={button}
                onClick={() => {
                  wizardConfirmed.current = true;
                  setRunConfirming(false);
                  wizardFormRef.current?.requestSubmit(
                    saveRunButtonRef.current,
                  );
                }}
              >
                Confirm run
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {id && id !== 'new' && !loading && experiment && (
        <article className="panel space-y-2 p-4">
          <h2 className="text-xl font-semibold">{experiment.name}</h2>
          <p>{experiment.description}</p>
          <p>Dataset: {experiment.dataset_name}</p>
          <p>Status: {experiment.status}</p>
          <p>Created: {new Date(experiment.created_at).toLocaleString()}</p>
          <p>Updated: {new Date(experiment.updated_at).toLocaleString()}</p>
          <h3 className="font-semibold">Selected models</h3>
          <ul>
            {experiment.models.map((model) => (
              <li key={model.id}>
                {model.provider} · {model.configuration_name} ·{' '}
                {model.model_name}
              </li>
            ))}
          </ul>
          {canManage && (
            <ExperimentActions
              tenantId={tenantId}
              userId={userId}
              experiment={experiment}
              onActivated={() => void loadDetail()}
              currentRun={currentRun}
              onRunCreated={(created) => {
                setCurrentRun(created);
                router.push(`${base}/${experiment.id}/runs/${created.id}`);
              }}
            />
          )}
          <ExperimentRuns
            tenantId={tenantId}
            experiment={experiment}
            selectedId={parts[1] === 'runs' ? parts[2] : undefined}
            onRunState={onRunState}
          />
        </article>
      )}
    </section>
  );
}
