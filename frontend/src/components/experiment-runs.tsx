'use client';

import Link from 'next/link';
import { RunComparison } from '@/components/run-comparison';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  experimentRequest,
  type CombinationPage,
  type Experiment,
  type ExperimentRun,
  type RunPage,
  type RunSummary,
  type RunResult,
} from '@/lib/experiment-api';

const button =
  'rounded border border-[var(--border)] px-3 py-2 disabled:opacity-50';
const PAGE = 25;
const date = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : '—';
const duration = (run: ExperimentRun) =>
  run.started_at
    ? `${Math.max(0, Math.round((new Date(run.completed_at ?? Date.now()).getTime() - new Date(run.started_at).getTime()) / 1000))} s`
    : '—';

export function ExperimentRuns({
  tenantId,
  experiment,
  selectedId,
  onRunState,
}: {
  tenantId: string;
  experiment: Experiment;
  selectedId?: string;
  onRunState?: (run: ExperimentRun) => void;
}) {
  const base = `/t/${encodeURIComponent(tenantId)}/experiments/${encodeURIComponent(experiment.id)}/runs`;
  const path = `/${encodeURIComponent(experiment.id)}/runs`;
  const [runs, setRuns] = useState<ExperimentRun[]>([]);
  const [runTotal, setRunTotal] = useState(0);
  const [runOffset, setRunOffset] = useState(0);
  const [run, setRun] = useState<ExperimentRun | null>(null);
  const [tab, setTab] = useState<'Overview' | 'Results' | 'Errors' | 'Compare'>(
    'Overview',
  );
  const [model, setModel] = useState('');
  const [status, setStatus] = useState('');
  const [datasetItem, setDatasetItem] = useState('');
  const [errorCategory, setErrorCategory] = useState('');
  const [selectedResponse, setSelectedResponse] = useState('');
  const [detail, setDetail] = useState<RunResult | null>(null);
  const [detailError, setDetailError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<CombinationPage | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const listSequence = useRef(0);
  const detailSequence = useRef(0);
  const pageSequence = useRef(0);

  useEffect(() => {
    const restore = () => {
      const query = new URLSearchParams(window.location.search);
      setTab(
        query.get('tab') === 'Compare'
          ? 'Compare'
          : query.get('tab') === 'Errors'
            ? 'Errors'
            : query.get('tab') === 'Results' || query.has('response')
              ? 'Results'
              : 'Overview',
      );
      setModel(query.get('model') ?? '');
      setStatus(query.get('status') ?? '');
      setDatasetItem(query.get('item') ?? '');
      setErrorCategory(query.get('error') ?? '');
      const page = Number(query.get('offset'));
      setOffset(Number.isSafeInteger(page) && page >= 0 ? page : 0);
      setSelectedResponse(query.get('response') ?? '');
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [selectedId, tenantId]);

  const navigate = (changes: Record<string, string | number>) => {
    const query = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === '' || value === 0) query.delete(key);
      else query.set(key, String(value));
    }
    window.history.pushState(
      null,
      '',
      `${window.location.pathname}${query.size ? `?${query}` : ''}`,
    );
    if ('tab' in changes) setTab(changes.tab as typeof tab);
    if ('model' in changes) setModel(String(changes.model));
    if ('status' in changes) setStatus(String(changes.status));
    if ('item' in changes) setDatasetItem(String(changes.item));
    if ('error' in changes) setErrorCategory(String(changes.error));
    if ('offset' in changes) setOffset(Number(changes.offset));
    if ('response' in changes) setSelectedResponse(String(changes.response));
  };

  const loadRuns = useCallback(async () => {
    const sequence = ++listSequence.current;
    setLoading(true);
    try {
      const page = await experimentRequest<RunPage>(
        tenantId,
        'experiments',
        `${path}/history?limit=${PAGE}&offset=${runOffset}`,
      );
      if (sequence === listSequence.current) {
        setRuns(page.items);
        setRunTotal(page.total);
        setError('');
      }
    } catch (cause) {
      if (sequence === listSequence.current) setError(errorMessage(cause));
    } finally {
      if (sequence === listSequence.current) setLoading(false);
    }
  }, [tenantId, path, runOffset]);

  const loadRun = useCallback(async () => {
    if (!selectedId) return;
    const sequence = ++detailSequence.current;
    try {
      const value = await experimentRequest<ExperimentRun>(
        tenantId,
        'experiments',
        `${path}/${encodeURIComponent(selectedId)}`,
      );
      if (sequence === detailSequence.current) {
        setRun(value);
        setError('');
        onRunState?.(value);
      }
      return true;
    } catch (cause) {
      if (sequence === detailSequence.current) setError(errorMessage(cause));
      return false;
    }
  }, [tenantId, path, selectedId, onRunState]);

  const loadPage = useCallback(async () => {
    if (!selectedId || tab === 'Overview' || tab === 'Compare') return;
    const sequence = ++pageSequence.current;
    const filters = new URLSearchParams({
      limit: String(PAGE),
      offset: String(offset),
    });
    if (model) filters.set('experiment_model_id', model);
    if (datasetItem && /^[0-9a-f-]{36}$/i.test(datasetItem))
      filters.set('dataset_item_id', datasetItem);
    if (errorCategory) filters.set('error_category', errorCategory);
    if (tab === 'Errors') filters.set('status', 'failed');
    else if (status) filters.set('status', status);
    try {
      const value = await experimentRequest<CombinationPage>(
        tenantId,
        'experiments',
        `${path}/${encodeURIComponent(selectedId)}/combinations?${filters}`,
      );
      if (sequence === pageSequence.current) {
        setPage(value);
        setPageError('');
        if (offset > 0 && offset >= value.total) {
          const corrected = Math.max(
            0,
            Math.floor((value.total - 1) / PAGE) * PAGE,
          );
          const query = new URLSearchParams(window.location.search);
          if (corrected) query.set('offset', String(corrected));
          else query.delete('offset');
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${query.size ? `?${query}` : ''}`,
          );
          setOffset(corrected);
        }
      }
    } catch (cause) {
      if (sequence === pageSequence.current) setPageError(errorMessage(cause));
    }
  }, [
    tenantId,
    path,
    selectedId,
    tab,
    model,
    status,
    datasetItem,
    errorCategory,
    offset,
  ]);

  useEffect(() => {
    if (
      !selectedId ||
      !selectedResponse ||
      !/^[0-9a-f-]{36}$/i.test(selectedResponse)
    ) {
      queueMicrotask(() => setDetail(null));
      return;
    }
    let active = true;
    queueMicrotask(() => {
      setDetail(null);
      setDetailError('');
    });
    void experimentRequest<RunResult>(
      tenantId,
      'experiments',
      `${path}/${encodeURIComponent(selectedId)}/results/${encodeURIComponent(selectedResponse)}`,
    )
      .then((value) => {
        if (active) setDetail(value);
      })
      .catch((cause) => {
        if (active) setDetailError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [tenantId, path, selectedId, selectedResponse, refreshKey]);

  useEffect(() => {
    const sequence = listSequence;
    queueMicrotask(() => {
      void loadRuns();
    });
    return () => {
      sequence.current++;
    };
  }, [loadRuns]);
  useEffect(() => {
    const sequence = detailSequence;
    queueMicrotask(() => {
      void loadRun();
    });
    return () => {
      sequence.current++;
    };
  }, [loadRun]);
  useEffect(() => {
    queueMicrotask(() => {
      setPage(null);
      setDetail(null);
    });
  }, [selectedId]);
  useEffect(() => {
    if (
      !selectedId ||
      run?.id !== selectedId ||
      !['pending', 'running'].includes(run.status)
    )
      return;
    let active = true;
    let pending = false;
    const check = () => {
      if (!active || document.hidden || pending) return;
      pending = true;
      void loadRun().finally(() => {
        pending = false;
      });
    };
    const timer = window.setInterval(check, 3000);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [selectedId, run?.id, run?.status, loadRun]);
  useEffect(() => {
    const sequence = pageSequence;
    queueMicrotask(() => {
      void loadPage();
    });
    return () => {
      sequence.current++;
    };
  }, [loadPage]);
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    void experimentRequest<RunSummary>(
      tenantId,
      'experiments',
      `${path}/${encodeURIComponent(selectedId)}/summary`,
    )
      .then((value) => {
        if (active) setSummary(value);
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause));
      });
    return () => {
      active = false;
      setSummary(null);
    };
  }, [tenantId, path, selectedId, refreshKey]);

  const refresh = () => {
    setRefreshKey((value) => value + 1);
    if (selectedId) void Promise.all([loadRun(), loadPage(), loadRuns()]);
    else void loadRuns();
  };
  const changeTab = (value: typeof tab) => {
    navigate({ tab: value, offset: 0 });
    setPage(null);
  };
  const progress =
    run &&
    run.total_combinations != null &&
    run.total_combinations > 0 &&
    run.completed_combinations != null
      ? Math.round(
          ((run.completed_combinations ?? 0) * 100) / run.total_combinations,
        )
      : null;
  const rows = page?.items ?? [];

  return (
    <section className="space-y-4" aria-label="Experiment runs">
      <div className="flex items-center gap-3">
        <h3 className="text-lg font-semibold">Runs</h3>
        <button className={button} onClick={refresh}>
          Refresh
        </button>
      </div>
      {loading && <p role="status">Loading runs…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && runs.length === 0 && !error && <p>No runs yet.</p>}
      {!loading && <p>{runTotal} runs</p>}
      <ul className="space-y-2">
        {runs.map((value) => (
          <li key={value.id}>
            <Link className="underline" href={`${base}/${value.id}`}>
              {value.id}
            </Link>{' '}
            · {value.status} · Created {date(value.created_at)} · Started{' '}
            {date(value.started_at)} · Completed {date(value.completed_at)} ·{' '}
            {value.completed_combinations ?? '—'}/
            {value.total_combinations ?? '—'} complete ·{' '}
            {value.failed_combinations ?? 0} failed ·{' '}
            {value.total_combinations && value.completed_combinations != null
              ? Math.round(
                  ((value.completed_combinations ?? 0) * 100) /
                    value.total_combinations,
                )
              : '—'}
            % · {duration(value)}
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <button
          className={button}
          disabled={runOffset === 0}
          onClick={() => setRunOffset(Math.max(0, runOffset - PAGE))}
        >
          Previous runs
        </button>
        <button
          className={button}
          disabled={runOffset + PAGE >= runTotal}
          onClick={() => setRunOffset(runOffset + PAGE)}
        >
          Next runs
        </button>
      </div>
      {selectedId && run?.id === selectedId && (
        <div className="space-y-4 border-t border-[var(--border)] pt-4">
          <h4 className="font-semibold">Run {run.id}</h4>
          <div className="flex gap-2" role="tablist">
            {(['Overview', 'Results', 'Errors', 'Compare'] as const).map(
              (value) => (
                <button
                  key={value}
                  role="tab"
                  aria-selected={tab === value}
                  className={button}
                  onClick={() => changeTab(value)}
                >
                  {value}
                </button>
              ),
            )}
          </div>
          {tab === 'Overview' && (
            <div role="tabpanel" className="space-y-2">
              <p>
                Experiment: {experiment.name} · Dataset:{' '}
                {experiment.dataset_name}
              </p>
              <p>
                Run status: {run.status} · Dataset items:{' '}
                {summary?.dataset_item_count ?? '—'}
              </p>
              <p>
                Expected: {run.total_combinations ?? '—'} · Completed:{' '}
                {run.completed_combinations ?? '—'} · Successful:{' '}
                {run.successful_combinations ?? '—'} · Failed:{' '}
                {run.failed_combinations ?? '—'}
              </p>
              <p>
                Progress: {progress == null ? 'Calculating…' : `${progress}%`}
              </p>
              <progress
                value={progress ?? undefined}
                max={100}
                aria-label="Execution progress"
              />
              {run.status === 'completed' &&
                (run.failed_combinations ?? 0) > 0 && (
                  <p role="status">Completed with failures</p>
                )}
              <p>
                Created: {date(run.created_at)} · Started:{' '}
                {date(run.started_at)} · Completed: {date(run.completed_at)} ·
                Duration: {duration(run)}
              </p>
              <p>
                Models:{' '}
                {summary?.models
                  .map((item) => `${item.provider_name} ${item.model_name}`)
                  .join(', ') ?? '—'}
              </p>
              {summary?.total_tokens != null && (
                <p>
                  Tokens: input {summary.input_tokens ?? '—'}, output{' '}
                  {summary.output_tokens ?? '—'}, total {summary.total_tokens}
                </p>
              )}
              {run.failure_summary && <p role="alert">{run.failure_summary}</p>}
            </div>
          )}
          {tab === 'Compare' && (
            <div role="tabpanel">
              <RunComparison
                tenantId={tenantId}
                experimentId={experiment.id}
                runId={run.id}
                experimentName={experiment.name}
                datasetName={experiment.dataset_name}
              />
            </div>
          )}
          {(tab === 'Results' || tab === 'Errors') && (
            <div role="tabpanel" className="space-y-3">
              {tab === 'Errors' && run.failure_summary && (
                <p role="alert">Run failure: {run.failure_summary}</p>
              )}
              <div className="flex gap-2">
                <label>
                  Model{' '}
                  <select
                    value={model}
                    onChange={(event) => {
                      navigate({
                        model: event.target.value,
                        offset: 0,
                        response: '',
                      });
                    }}
                  >
                    <option value="">All models</option>
                    {summary?.models.map((item) => (
                      <option
                        key={item.experiment_model_id}
                        value={item.experiment_model_id}
                      >
                        {item.provider_name} {item.model_name}
                      </option>
                    ))}
                  </select>
                </label>
                {tab === 'Results' && (
                  <label>
                    Status{' '}
                    <select
                      value={status}
                      onChange={(event) => {
                        navigate({
                          status: event.target.value,
                          offset: 0,
                          response: '',
                        });
                      }}
                    >
                      <option value="">All statuses</option>
                      {(
                        ['pending', 'running', 'completed', 'failed'] as const
                      ).map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Dataset item ID{' '}
                  <input
                    className="rounded border border-[var(--border)]"
                    value={datasetItem}
                    placeholder="UUID"
                    onChange={(event) =>
                      navigate({
                        item: event.target.value,
                        offset: 0,
                        response: '',
                      })
                    }
                  />
                </label>
                <label>
                  Error category{' '}
                  <select
                    value={errorCategory}
                    onChange={(event) =>
                      navigate({
                        error: event.target.value,
                        offset: 0,
                        response: '',
                      })
                    }
                  >
                    <option value="">All errors</option>
                    {[
                      'invalid_request',
                      'authentication_error',
                      'permission_denied',
                      'model_not_found',
                      'unsupported_parameter',
                      'rate_limit',
                      'quota_exceeded',
                      'timeout',
                      'connection_error',
                      'provider_unavailable',
                      'invalid_response',
                      'unknown_error',
                    ].map((value) => (
                      <option key={value} value={value}>
                        {value.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {datasetItem && !/^[0-9a-f-]{36}$/i.test(datasetItem) && (
                <p role="alert">Enter a valid dataset item ID.</p>
              )}
              {pageError && <p role="alert">{pageError}</p>}
              {!page && !pageError && (
                <p role="status">Loading combinations…</p>
              )}
              {page && (
                <>
                  <p>{page.total} combinations</p>
                  {rows.length === 0 && (
                    <p>No {tab.toLowerCase()} on this page.</p>
                  )}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr>
                          <th scope="col">Item</th>
                          <th scope="col">Model</th>
                          <th scope="col">Status</th>
                          <th scope="col">Input</th>
                          <th scope="col">Output</th>
                          <th scope="col">Total</th>
                          <th scope="col">Error</th>
                          <th scope="col">Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((item) => (
                          <tr
                            key={`${item.experiment_run_item_id}:${item.experiment_run_model_id}`}
                            className="border-t border-[var(--border)]"
                          >
                            <td>
                              Item {item.ordinal + 1}
                              <br />
                              <span className="text-xs">
                                {item.dataset_item_id}
                              </span>
                            </td>
                            <td>
                              {item.provider_name} {item.model_name}
                            </td>
                            <td>
                              {item.status === 'pending'
                                ? 'Awaiting result'
                                : item.status}
                            </td>
                            <td>{item.input_tokens ?? '—'}</td>
                            <td>{item.output_tokens ?? '—'}</td>
                            <td>{item.total_tokens ?? '—'}</td>
                            <td>{item.error_code ?? '—'}</td>
                            <td>
                              {item.response_id &&
                              ['completed', 'failed'].includes(item.status) ? (
                                <button
                                  className={button}
                                  onClick={() =>
                                    navigate({ response: item.response_id! })
                                  }
                                >
                                  Inspect
                                </button>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex gap-2">
                    <button
                      className={button}
                      disabled={offset === 0}
                      onClick={() =>
                        navigate({ offset: Math.max(0, offset - PAGE) })
                      }
                    >
                      Previous
                    </button>
                    <button
                      className={button}
                      disabled={offset + PAGE >= page.total}
                      onClick={() => navigate({ offset: offset + PAGE })}
                    >
                      Next
                    </button>
                  </div>
                </>
              )}
              {selectedResponse && (
                <aside
                  aria-label="Response inspector"
                  className="panel space-y-3 p-4"
                >
                  <div className="flex justify-between">
                    <h5 className="font-semibold">Response details</h5>
                    <button
                      className={button}
                      onClick={() => navigate({ response: '' })}
                    >
                      Close
                    </button>
                  </div>
                  {detailError && <p role="alert">{detailError}</p>}
                  {!detail && !detailError && (
                    <p role="status">Loading response…</p>
                  )}
                  {detail && (
                    <>
                      <p>
                        Item {detail.ordinal + 1} · {detail.provider_name}{' '}
                        {detail.model_name} · {detail.status}
                      </p>
                      <div>
                        <h6 className="font-semibold">Prompt</h6>
                        <pre className="whitespace-pre-wrap break-words">
                          {detail.prompt}
                        </pre>
                      </div>
                      {detail.context !== null && (
                        <div>
                          <h6 className="font-semibold">Context</h6>
                          <pre className="whitespace-pre-wrap break-words">
                            {detail.context}
                          </pre>
                        </div>
                      )}
                      {detail.reference_response !== null && (
                        <div>
                          <h6 className="font-semibold">Reference</h6>
                          <pre className="whitespace-pre-wrap break-words">
                            {detail.reference_response}
                          </pre>
                        </div>
                      )}
                      {detail.response_text !== null && (
                        <div>
                          <h6 className="font-semibold">Output</h6>
                          <pre className="whitespace-pre-wrap break-words">
                            {detail.response_text}
                          </pre>
                        </div>
                      )}
                      <p>
                        Tokens: input {detail.input_tokens ?? '—'}, output{' '}
                        {detail.output_tokens ?? '—'}, total{' '}
                        {detail.total_tokens ?? '—'} · Attempts:{' '}
                        {detail.attempt_count}
                      </p>
                      {detail.status === 'failed' && (
                        <p role="alert">
                          {detail.error_code}: {detail.error_message}
                        </p>
                      )}
                    </>
                  )}
                </aside>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
