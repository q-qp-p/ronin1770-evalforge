'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  evaluationAllPages,
  evaluationRequest,
  jsonRequest,
  type QueueItem,
} from '@/lib/evaluation-api';
import { ApiError, errorMessage } from '@/lib/api';
import { weightedPreview } from '@/lib/weighted-score';

type Criterion = {
  key: string;
  label: string;
  kind: 'numeric' | 'pass_fail' | 'labeled';
  scale?: { min: number; max: number; step: number };
  options?: { id: string; label: string; value: number; description?: string }[];
  weight: number;
  required: boolean;
  normalization_min?: number | null;
  normalization_max?: number | null;
  guidance?: string;
  allow_na?: boolean;
  allow_unable?: boolean;
  require_rationale?: boolean;
};
type Detail = {
  task_id: string;
  assignment_id: string;
  batch_label: string;
  neutral_label: string;
  position: number;
  total: number;
  status: string;
  prompt: string;
  context: string | null;
  response_text: string;
  criteria: Criterion[];
  revision: number;
  submission?: { weighted_total: string | number | null; weighted_total_reason: string | null };
  draft?: {
    criteria: {
      criterion_key: string;
      value: string | number | null;
      selected_option_id?: string;
      rationale?: string;
    }[];
    feedback?: string;
    revision: number;
  };
};

export function ServerEvaluationWorkspace({
  tenantId,
  taskId,
}: {
  tenantId: string;
  taskId: string;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState('');
  const [submittedTotal, setSubmittedTotal] = useState<{ weighted_total: string | number | null; weighted_total_reason: string | null } | null>(null);
  const [rationales, setRationales] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const replayKey = useRef(crypto.randomUUID());
  const [conflict, setConflict] = useState(false);
  const [activeTab, setActiveTab] = useState<'response' | 'rubric'>('response');
  const responseTab = useRef<HTMLButtonElement>(null);
  const rubricTab = useRef<HTMLButtonElement>(null);
  const [neighbors, setNeighbors] = useState<{
    previous: QueueItem | null;
    next: QueueItem | null;
  }>({ previous: null, next: null });
  const [navigationError, setNavigationError] = useState('');
  const baseline = useRef('');
  const currentForm = JSON.stringify({ scores, rationales, feedback });
  const dirty =
    !!detail &&
    detail.status !== 'submitted' &&
    currentForm !== baseline.current;
  const navigationAtRisk = dirty || busy;

  useEffect(() => {
    let cancelled = false;
    void evaluationAllPages<QueueItem>(tenantId, 'evaluation-queue/tasks')
      .then((items) => {
        if (cancelled) return;
        const index = items.findIndex((item) => item.task_id === taskId);
        if (index < 0) return;
        const sameAssignment = (item: QueueItem | undefined) =>
          item?.assignment_id === items[index].assignment_id ? item : null;
        setNeighbors({
          previous: sameAssignment(items[index - 1]),
          next: sameAssignment(items[index + 1]),
        });
      })
      .catch(() => {
        if (!cancelled)
          setNavigationError(
            'Task navigation is unavailable. Return to My evaluation queue to choose a task.',
          );
      });
    return () => {
      cancelled = true;
    };
  }, [tenantId, taskId]);

  useEffect(() => {
    if (!navigationAtRisk) return;
    const message = 'Leave this evaluation? Unsaved changes will be lost.';
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = message;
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
        link.hasAttribute('download') ||
        link.origin !== window.location.origin ||
        link.href === window.location.href
      )
        return;
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', linkClick, true);
    window.history.pushState(
      { evalforgeEvaluationGuard: true },
      '',
      window.location.href,
    );
    const backNavigation = () => {
      if (window.confirm(message)) {
        window.removeEventListener('popstate', backNavigation);
        window.history.back();
      } else {
        window.history.pushState(
          { evalforgeEvaluationGuard: true },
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
  }, [navigationAtRisk]);
  async function reload() {
    try {
      const data = await evaluationRequest<Detail>(
        tenantId,
        `evaluation-queue/tasks/${encodeURIComponent(taskId)}`,
      );
      baseline.current = JSON.stringify({
        scores: Object.fromEntries(
          (data.draft?.criteria ?? []).map((score) => [
            score.criterion_key,
            String(score.selected_option_id ?? score.value ?? ''),
          ]),
        ),
        rationales: Object.fromEntries(
          (data.draft?.criteria ?? []).map((score) => [
            score.criterion_key,
            score.rationale ?? '',
          ]),
        ),
        feedback: data.draft?.feedback ?? '',
      });
      setDetail(data);
      setSubmittedTotal(data.submission ?? null);
      setScores(
        Object.fromEntries(
          (data.draft?.criteria ?? []).map((score) => [
            score.criterion_key,
            String(score.selected_option_id ?? score.value ?? ''),
          ]),
        ),
      );
      setRationales(
        Object.fromEntries(
          (data.draft?.criteria ?? []).map((score) => [
            score.criterion_key,
            score.rationale ?? '',
          ]),
        ),
      );
      setFeedback(data.draft?.feedback ?? '');
      replayKey.current = crypto.randomUUID();
      setConflict(false);
      setError('');
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  useEffect(() => {
    void evaluationRequest<Detail>(
      tenantId,
      `evaluation-queue/tasks/${encodeURIComponent(taskId)}`,
    )
      .then((data) => {
        baseline.current = JSON.stringify({
          scores: Object.fromEntries(
            (data.draft?.criteria ?? []).map((score) => [
              score.criterion_key,
              String(score.selected_option_id ?? score.value ?? ''),
            ]),
          ),
          rationales: Object.fromEntries(
            (data.draft?.criteria ?? []).map((score) => [
              score.criterion_key,
              score.rationale ?? '',
            ]),
          ),
          feedback: data.draft?.feedback ?? '',
        });
        setDetail(data);
        setSubmittedTotal(data.submission ?? null);
        setScores(
          Object.fromEntries(
            (data.draft?.criteria ?? []).map((score) => [
              score.criterion_key,
              String(score.selected_option_id ?? score.value ?? ''),
            ]),
          ),
        );
        setRationales(
          Object.fromEntries(
            (data.draft?.criteria ?? []).map((score) => [
              score.criterion_key,
              score.rationale ?? '',
            ]),
          ),
        );
        setFeedback(data.draft?.feedback ?? '');
      })
      .catch((cause) => setError(errorMessage(cause)));
  }, [tenantId, taskId]);

  function scorePayload() {
    return detail!.criteria
      .filter((criterion) => scores[criterion.key] !== undefined && scores[criterion.key] !== '')
      .map((criterion) => {
        const value = scores[criterion.key];
        const rationale = rationales[criterion.key] ?? null;
        if (value === 'not_applicable' || value === 'unable_to_verify')
          return { criterion_key: criterion.key, value, rationale };
        if (criterion.kind === 'numeric')
          return {
            criterion_key: criterion.key,
            value: Number(value),
            rationale,
          };
        if (criterion.kind === 'labeled')
          return {
            criterion_key: criterion.key,
            value: null,
            selected_option_id: value,
            rationale,
          };
        return { criterion_key: criterion.key, value, rationale };
      });
  }

  async function saveDraft() {
    if (!detail) return;
    const savedForm = currentForm;
    setBusy(true);
    try {
      const saved = await evaluationRequest<{ revision: number }>(
        tenantId,
        `evaluation-queue/tasks/${encodeURIComponent(taskId)}/draft`,
        jsonRequest('PUT', {
          criteria: scorePayload(),
          feedback,
          expected_draft_revision: detail.draft?.revision ?? 0,
        }),
      );
      setDetail({
        ...detail,
        status: 'in_progress',
        draft: { criteria: [], feedback, revision: saved.revision },
      });
      baseline.current = savedForm;
      setError('');
    } catch (cause) {
      setConflict(cause instanceof ApiError && cause.kind === 'conflict');
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!detail) return;
    setBusy(true);
    try {
      const submitted = await evaluationRequest<{ weighted_total: string | number | null; weighted_total_reason: string | null }>(
        tenantId,
        `evaluation-queue/tasks/${encodeURIComponent(taskId)}/submissions`,
        jsonRequest(
          'POST',
          {
            criteria: scorePayload(),
            feedback,
            expected_draft_revision: detail.draft?.revision ?? 0,
            expected_task_revision: detail.revision,
          },
          replayKey.current,
        ),
      );
      setSubmittedTotal(submitted);
      setDetail({ ...detail, status: 'submitted' });
      baseline.current = currentForm;
      setError('');
    } catch (cause) {
      setConflict(cause instanceof ApiError && cause.kind === 'conflict');
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  if (error && !detail)
    return (
      <p role="alert">
        {error} <button onClick={() => void reload()}>Retry</button>
      </p>
    );
  if (!detail) return <p role="status">Loading evaluation…</p>;
  const preview = weightedPreview(detail.criteria, scores);
  const total = detail.status === 'submitted'
    ? submittedTotal?.weighted_total == null ? null : Number(submittedTotal.weighted_total).toFixed(2)
    : preview;
  const legacyUnavailable = detail.criteria.some((criterion) =>
    criterion.kind === 'labeled' && criterion.normalization_min == null && Boolean(scores[criterion.key]),
  ) || submittedTotal?.weighted_total_reason === 'LEGACY_LABEL_BOUNDS_UNAVAILABLE';
  const missingRequired = detail.criteria.filter((criterion) => criterion.required && !scores[criterion.key]);
  const taskHref = (item: QueueItem) =>
    item.status === 'submitted' && item.submission_id
      ? `/t/${encodeURIComponent(tenantId)}/evaluations/history/${encodeURIComponent(item.submission_id)}`
      : `/t/${encodeURIComponent(tenantId)}/evaluation/${encodeURIComponent(item.task_id)}`;
  const tabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    tab: 'response' | 'rubric',
  ) => {
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    )
      return;
    event.preventDefault();
    const target =
      event.key === 'Home'
        ? 'response'
        : event.key === 'End'
          ? 'rubric'
          : tab === 'response'
            ? 'rubric'
            : 'response';
    setActiveTab(target);
    (target === 'response' ? responseTab : rubricTab).current?.focus();
  };
  return (
    <section className="min-w-0 space-y-4">
      <header className="sticky top-0 z-20 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 shadow-sm">
        <p className="text-sm">
          {detail.batch_label} · Task {detail.position} of {detail.total} ·{' '}
          {dirty
            ? 'Unsaved changes'
            : detail.status === 'submitted'
              ? 'Submitted'
              : detail.draft
                ? 'Draft saved'
                : 'No draft saved'}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-xl font-bold">{detail.neutral_label}</h2>
          {neighbors.previous && (
            <Link
              className="rounded border px-3 py-2"
              href={taskHref(neighbors.previous)}
            >
              Previous task
            </Link>
          )}
          {neighbors.next && (
            <Link
              className="rounded border px-3 py-2"
              href={taskHref(neighbors.next)}
            >
              Next task
            </Link>
          )}
          <Link
            className="rounded border px-3 py-2"
            href={`/t/${encodeURIComponent(tenantId)}/my-queue`}
          >
            My evaluation queue
          </Link>
        </div>
        {navigationError && <p role="status">{navigationError}</p>}
      </header>
      <p className="text-sm">
        Structured model and provider details are hidden. Prompt and response
        text may identify a model.
      </p>
      <div
        role="tablist"
        aria-label="Evaluation sections"
        className="flex gap-2 md:hidden"
      >
        <button
          ref={responseTab}
          id="evaluation-response-tab"
          type="button"
          role="tab"
          aria-selected={activeTab === 'response'}
          aria-controls="evaluation-response-panel"
          tabIndex={activeTab === 'response' ? 0 : -1}
          className="rounded border px-4 py-2"
          onClick={() => setActiveTab('response')}
          onKeyDown={(event) => tabKeyDown(event, 'response')}
        >
          Response
        </button>
        <button
          ref={rubricTab}
          id="evaluation-rubric-tab"
          type="button"
          role="tab"
          aria-selected={activeTab === 'rubric'}
          aria-controls="evaluation-rubric-panel"
          tabIndex={activeTab === 'rubric' ? 0 : -1}
          className="rounded border px-4 py-2"
          onClick={() => setActiveTab('rubric')}
          onKeyDown={(event) => tabKeyDown(event, 'rubric')}
        >
          Rubric
        </button>
      </div>
      <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
        <div
          id="evaluation-response-panel"
          role="tabpanel"
          aria-labelledby="evaluation-response-tab"
          tabIndex={0}
          className={`${activeTab === 'response' ? '' : 'hidden'} min-w-0 space-y-4 md:block md:max-h-[calc(100vh-13rem)] md:overflow-y-auto`}
        >
          <article className="panel min-w-0 p-4">
            <h2 className="font-bold">Prompt</h2>
            <pre className="whitespace-pre-wrap break-words">
              {detail.prompt}
            </pre>
            {detail.context && (
              <details className="mt-3">
                <summary className="cursor-pointer font-bold">Context</summary>
                <pre className="whitespace-pre-wrap break-words">
                  {detail.context}
                </pre>
              </details>
            )}
          </article>
          <article className="panel min-w-0 p-4">
            <h2 className="font-bold">Response</h2>
            <pre className="whitespace-pre-wrap break-words">
              {detail.response_text}
            </pre>
          </article>
        </div>
        <div
          id="evaluation-rubric-panel"
          role="tabpanel"
          aria-labelledby="evaluation-rubric-tab"
          tabIndex={0}
          className={`${activeTab === 'rubric' ? '' : 'hidden'} min-w-0 md:block md:max-h-[calc(100vh-13rem)] md:overflow-y-auto`}
        >
          <p role="status">{detail.status === 'submitted' ? 'Weighted total' : 'Provisional weighted total'}: {total == null ? '—' : `${total}%`}</p>
          {detail.status !== 'submitted' && missingRequired.length > 0 && <p role="status">Incomplete: {missingRequired.length} required score{missingRequired.length === 1 ? '' : 's'} missing.</p>}
          {total == null && legacyUnavailable && <p>Weighted total unavailable for this rubric version.</p>}
          {detail.status === 'submitted' ? (
            <p role="status">Evaluation submitted.</p>
          ) : (
            <div className="panel min-w-0 space-y-4 p-4">
              <h2 className="font-bold">Rubric</h2>
              {detail.criteria.map((criterion) => (
                <div className="block" key={criterion.key}>
                  <strong>{criterion.label}</strong>
                  <span> · {criterion.weight}% · {criterion.required ? 'Required' : 'Optional'}</span>
                  {criterion.guidance && <p>{criterion.guidance}</p>}
                  {criterion.kind === 'numeric' && criterion.scale && <p>Scale: {criterion.scale.min} to {criterion.scale.max}</p>}
                  {criterion.kind === 'labeled' && criterion.options?.some((option) => option.description) &&
                    <ul>{criterion.options.map((option) => <li key={option.id}>{option.label}: {option.description}</li>)}</ul>}
                  {criterion.kind === 'numeric' && criterion.scale && !criterion.allow_na && !criterion.allow_unable &&
                   (criterion.scale.max - criterion.scale.min) / criterion.scale.step <= 5 ? (
                    <fieldset className="mt-2 flex flex-wrap gap-3" aria-label={criterion.label}>
                      <legend className="sr-only">{criterion.label} score</legend>
                      {Array.from({ length: Math.floor((criterion.scale.max - criterion.scale.min) / criterion.scale.step) + 1 },
                        (_, i) => criterion.scale!.min + i * criterion.scale!.step).map((value) => (
                        <label className="flex items-center gap-1" key={value}>
                          <input type="radio" name={`score-${criterion.key}`} value={value}
                            checked={scores[criterion.key] === String(value)}
                            onChange={() => setScores({ ...scores, [criterion.key]: String(value) })}
                            className="focus-visible:outline-2 focus-visible:outline-offset-2" />
                          {value}
                        </label>
                      ))}
                    </fieldset>
                  ) : <select
                    aria-label={criterion.label}
                    className="mt-1 block w-full rounded border p-2 focus-visible:outline-2 focus-visible:outline-offset-2"
                    value={scores[criterion.key] ?? ''}
                    onChange={(event) =>
                      setScores({
                        ...scores,
                        [criterion.key]: event.target.value,
                      })
                    }
                  >
                    <option value="">Select a score</option>
                    {criterion.kind === 'numeric' &&
                      criterion.scale &&
                      Array.from(
                        {
                          length:
                            Math.floor(
                              (criterion.scale.max - criterion.scale.min) /
                                criterion.scale.step,
                            ) + 1,
                        },
                        (_, i) =>
                          criterion.scale!.min + i * criterion.scale!.step,
                      ).map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    {criterion.kind === 'pass_fail' && (
                      <>
                        <option value="pass">Pass</option>
                        <option value="fail">Fail</option>
                      </>
                    )}
                    {criterion.kind === 'labeled' &&
                      criterion.options?.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    {criterion.allow_na && (
                      <option value="not_applicable">Not applicable</option>
                    )}
                    {criterion.allow_unable && (
                      <option value="unable_to_verify">Unable to verify</option>
                    )}
                  </select>}
                  {criterion.require_rationale && (
                    <textarea
                      className="mt-2 block w-full rounded border p-2"
                      aria-label={`${criterion.label} rationale`}
                      value={rationales[criterion.key] ?? ''}
                      onChange={(event) =>
                        setRationales({
                          ...rationales,
                          [criterion.key]: event.target.value,
                        })
                      }
                    />
                  )}
                </div>
              ))}
              <label className="block">
                Feedback
                <textarea
                  className="mt-1 block w-full rounded border p-2"
                  value={feedback}
                  onChange={(event) => setFeedback(event.target.value)}
                />
              </label>
              {error && (
                <p role="alert">
                  {error}
                  {conflict ? (
                    <>
                      {' '}
                      Your unsaved edits are still here. Reloading will replace
                      them with the server version.{' '}
                      <button
                        className="underline"
                        onClick={() => void reload()}
                      >
                        Reload server version
                      </button>
                    </>
                  ) : (
                    <>
                      {' '}
                      <button
                        className="underline"
                        onClick={() => void reload()}
                      >
                        Check server state
                      </button>
                    </>
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      {detail.status !== 'submitted' && (
        <footer className="sticky bottom-0 z-20 flex flex-wrap gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 shadow-sm">
          <button
            className="rounded border p-2"
            disabled={busy}
            onClick={saveDraft}
          >
            Save draft
          </button>
          <button
            className="rounded border p-2"
            disabled={
              busy ||
              detail.criteria.some(
                (criterion) =>
                  (criterion.required && !scores[criterion.key]) ||
                  (Boolean(scores[criterion.key]) && criterion.require_rationale &&
                    !rationales[criterion.key]?.trim()),
              )
            }
            onClick={submit}
          >
            Submit evaluation
          </button>
        </footer>
      )}
    </section>
  );
}
