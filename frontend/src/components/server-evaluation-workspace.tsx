'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  evaluationAllPages,
  evaluationRequest,
  jsonRequest,
  type QueueItem,
} from '@/lib/evaluation-api';
import { ApiError, errorMessage } from '@/lib/api';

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
  rubric: { name: string; version: number };
  position: number;
  total: number;
  status: string;
  prompt: string;
  context: string | null;
  response_text: string;
  criteria: Criterion[];
  revision: number;
  submission?: { id: string; weighted_total: string | number | null; weighted_total_reason: string | null };
  draft?: {
    criteria: {
      criterion_key: string;
      value: string | number | null;
      selected_option_id?: string;
      rationale?: string;
    }[];
    feedback?: string;
    revision: number;
    updated_at?: string;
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
  const router = useRouter();
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [retryVerified, setRetryVerified] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [saveStatus, setSaveStatus] = useState('');
  const [conflictCopy, setConflictCopy] = useState('');
  const conflictCopyRef = useRef<HTMLTextAreaElement>(null);
  const conflictTrigger = useRef<HTMLElement | null>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const confirmTrigger = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const attempt = useRef<{ key: string; body: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [activeTab, setActiveTab] = useState<'response' | 'rubric'>('response');
  const [mobilePanels, setMobilePanels] = useState(false);
  const responseTab = useRef<HTMLButtonElement>(null);
  const rubricTab = useRef<HTMLButtonElement>(null);
  const [neighbors, setNeighbors] = useState<{
    previous: QueueItem | null;
    next: QueueItem | null;
  }>({ previous: null, next: null });
  const [navigationError, setNavigationError] = useState('');
  const baseline = useRef('');
  const currentForm = JSON.stringify({ scores, rationales, feedback });
  const currentFormRef = useRef(currentForm);
  currentFormRef.current = currentForm;
  const dirty =
    !!detail &&
    detail.status !== 'submitted' &&
    currentForm !== baseline.current;
  const navigationAtRisk = dirty || busy;

  useEffect(() => {
    if (!window.matchMedia) return;
    const media = window.matchMedia('(max-width: 767px)');
    const update = () => setMobilePanels(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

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
      if (data.status === 'submitted' && data.submission?.id) {
        router.push(`/t/${encodeURIComponent(tenantId)}/evaluations/history/${encodeURIComponent(data.submission.id)}`);
      }
      attempt.current = null;
      setUncertain(false);
      setRetryVerified(false);
      setReviewing(false);
      setConflict(false);
      setError('');
      setSaveStatus(data.draft ? `Draft saved, revision ${data.draft.revision}.` : 'No draft saved.');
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
        if (data.status === 'submitted' && data.submission?.id) {
          router.push(`/t/${encodeURIComponent(tenantId)}/evaluations/history/${encodeURIComponent(data.submission.id)}`);
          return;
        }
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
  }, [tenantId, taskId, router]);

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
    const payload = scorePayload();
    const savedFeedback = feedback;
    setBusy(true);
    setSaveStatus('Saving draft…');
    try {
      const saved = await evaluationRequest<{ revision: number; updated_at?: string }>(
        tenantId,
        `evaluation-queue/tasks/${encodeURIComponent(taskId)}/draft`,
        jsonRequest('PUT', {
          criteria: payload,
          feedback: savedFeedback,
          expected_draft_revision: detail.draft?.revision ?? 0,
        }),
      );
      setDetail({
        ...detail,
        status: 'in_progress',
        draft: { criteria: [], feedback: savedFeedback, revision: saved.revision },
      });
      baseline.current = savedForm;
      setSaveStatus(`Draft saved, revision ${saved.revision}${saved.updated_at ? ` at ${new Date(saved.updated_at).toLocaleString()}` : ''}.${currentFormRef.current !== savedForm ? ' Newer edits remain unsaved.' : ''}`);
      setError('');
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === 'conflict') {
        showConflict('Draft changed on the server. Your edits remain available.');
      } else setSaveStatus('Draft save failed. Your edits remain available.');
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (confirming) cancelButton.current?.focus();
    else if (reviewing) reviewButton.current?.focus();
  }, [confirming, reviewing]);

  useEffect(() => {
    if (conflict) conflictCopyRef.current?.focus();
  }, [conflict]);

  function showConflict(message: string) {
    conflictTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConflictCopy(JSON.stringify({ scores, rationales, feedback }, null, 2));
    setConflict(true);
    setReviewing(false);
    setSaveStatus(message);
  }

  function closeConflict() {
    setConflict(false);
    setTimeout(() => {
      if (conflictTrigger.current?.isConnected) conflictTrigger.current.focus();
      else document.querySelector<HTMLElement>('#evaluation-rubric-panel select, #evaluation-rubric-panel input, #evaluation-rubric-panel textarea')?.focus();
    }, 0);
  }

  const missingRequired = detail?.criteria.filter((criterion) =>
    (criterion.required && !scores[criterion.key]) ||
    (Boolean(scores[criterion.key]) && criterion.require_rationale && !rationales[criterion.key]?.trim()),
  ) ?? [];

  function startReview() {
    if (!detail || busy || missingRequired.length) return;
    setActiveTab('rubric');
    setReviewing(true);
    setAnnouncement('Review scores and comments before final confirmation.');
  }

  async function reconcile() {
    const current = await evaluationRequest<Detail>(tenantId, `evaluation-queue/tasks/${encodeURIComponent(taskId)}`);
    if (current.status === 'submitted' && current.submission?.id) {
      setAnnouncement('Submission confirmed. Opening the read-only receipt.');
      router.push(`/t/${encodeURIComponent(tenantId)}/evaluations/history/${encodeURIComponent(current.submission.id)}`);
      return true;
    }
    if (current.revision !== detail?.revision || (current.draft?.revision ?? 0) !== (detail.draft?.revision ?? 0)) {
      showConflict('Task or draft changed on the server. Your edits remain available.');
      setError('Task or draft changed. Reload the server version before submitting.');
      setUncertain(false);
      setRetryVerified(false);
      attempt.current = null;
      return true;
    }
    if (current.status !== 'pending' && current.status !== 'in_progress') {
      setError('Task is no longer available for submission. Reload the server version.');
      setUncertain(false);
      setRetryVerified(false);
      attempt.current = null;
      return true;
    }
    setUncertain(true);
    setRetryVerified(true);
    setError('No submission is visible yet. You may retry the identical request.');
    return false;
  }

  async function checkServerState() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setRetryVerified(false);
    try { await reconcile(); }
    catch { setError('Could not check server state. Try checking again.'); }
    finally { submitting.current = false; setBusy(false); }
  }

  async function submit() {
    if (!detail || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setRetryVerified(false);
    setConfirming(false);
    setAnnouncement('Submission pending.');
    try {
      if (!attempt.current) {
        attempt.current = {
          key: crypto.randomUUID(),
          body: JSON.stringify({
            criteria: scorePayload(), feedback,
            expected_draft_revision: detail.draft?.revision ?? 0,
            expected_task_revision: detail.revision,
          }),
        };
      }
      const submitted = await evaluationRequest<{ submission_id: string }>(
        tenantId,
        `evaluation-queue/tasks/${encodeURIComponent(taskId)}/submissions`,
        { method: 'POST', body: attempt.current.body, headers: { 'content-type': 'application/json', 'Idempotency-Key': attempt.current.key } },
      );
      setAnnouncement('Submission confirmed. Opening the read-only receipt.');
      setError('');
      router.push(`/t/${encodeURIComponent(tenantId)}/evaluations/history/${encodeURIComponent(submitted.submission_id)}`);
    } catch (cause) {
      if (cause instanceof ApiError && (cause.kind === 'network' || cause.kind === 'server' || cause.code === 'already_submitted')) {
        setAnnouncement('Submission outcome uncertain. Checking the server.');
        try { await reconcile(); }
        catch { setUncertain(true); setRetryVerified(false); setError('Could not verify submission. Check server state before retrying.'); }
      } else {
        if (cause instanceof ApiError && cause.kind === 'conflict')
          showConflict('Submission blocked by a revision conflict. Your edits remain available.');
        setError(errorMessage(cause));
        attempt.current = null;
        setReviewing(false);
      }
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  if (error && !detail)
    return (
      <p role="alert">
        {error} <button onClick={() => void reload()}>Retry</button>
      </p>
    );
  if (!detail) return <p role="status">Loading evaluation…</p>;
  const total = submittedTotal?.weighted_total == null ? null : Number(submittedTotal.weighted_total).toFixed(2);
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
  if (reviewing) return (
    <section className="mx-auto max-w-3xl space-y-4 p-3" aria-labelledby="review-title">
      <h1 id="review-title" className="text-2xl font-bold">Review submission</h1>
      <p>{detail.neutral_label} · {detail.batch_label} · {detail.rubric.name} version {detail.rubric.version}</p>
      <p role="status" aria-live="polite">{announcement}</p>
      <p>Check every score and comment. Final submissions cannot be edited.</p>
      <p>The server-calculated weighted total will appear on the receipt after submission.</p>
      <div className="overflow-x-auto rounded border">
        <table className="w-full min-w-[32rem] text-left">
          <thead><tr><th scope="col" className="p-2">Criterion</th><th scope="col" className="p-2">Weight</th><th scope="col" className="p-2">Score</th><th scope="col" className="p-2">Rationale</th></tr></thead>
          <tbody>{detail.criteria.map((criterion) => <tr key={criterion.key} className="border-t">
            <th scope="row" className="p-2">{criterion.label}{criterion.required ? ' (required)' : ''}</th>
            <td className="p-2">{criterion.weight}%</td>
            <td className="p-2">{criterion.kind === 'labeled' ? criterion.options?.find((option) => option.id === scores[criterion.key])?.label ?? '—' : scores[criterion.key] || '—'}</td>
            <td className="whitespace-pre-wrap break-words p-2">{rationales[criterion.key]?.trim() || '—'}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="rounded border p-3"><h2 className="font-bold">Overall feedback</h2><p className="whitespace-pre-wrap break-words">{feedback.trim() || 'No feedback'}</p></div>
      {error && <p role="alert">{error}</p>}
      {uncertain && <div className="space-y-2" role="status">
        <p>Submission outcome is uncertain. Check the server before retrying the identical request.</p>
        <button className="rounded border p-2" disabled={busy} onClick={() => void checkServerState()}>Check server state</button>{' '}
        <button className="rounded border p-2" disabled={busy || !retryVerified} onClick={() => void submit()}>Retry identical submission</button>
      </div>}
      {!uncertain && <div className="flex flex-wrap gap-2">
        <button ref={reviewButton} className="rounded border p-2" disabled={busy} onClick={() => { setReviewing(false); setConfirming(false); setError(''); }}>Edit scores</button>
        <button ref={confirmTrigger} className="rounded border p-2" disabled={busy || missingRequired.length > 0} onClick={() => setConfirming(true)}>Confirm submission</button>
      </div>}
      {confirming && <div role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-warning" onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) { event.preventDefault(); setConfirming(false); setTimeout(() => confirmTrigger.current?.focus(), 0); }
        if (event.key === 'Tab') {
          const controls = (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
          if (controls.length < 2) return;
          if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
          else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
        }
      }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-4 overflow-y-auto rounded bg-[var(--panel)] p-5 text-[var(--ink)]">
          <h2 id="confirm-title" className="text-xl font-bold">Submit this evaluation?</h2>
          <p id="confirm-warning">This submission is final and cannot be edited or withdrawn.</p>
          <div className="flex gap-2">
            <button ref={cancelButton} className="rounded border p-2" disabled={busy} onClick={() => { setConfirming(false); setTimeout(() => confirmTrigger.current?.focus(), 0); }}>Cancel</button>
            <button className="rounded border p-2" disabled={busy} onClick={() => void submit()}>Submit final evaluation</button>
          </div>
        </div>
      </div>}
    </section>
  );
  return (
    <section className="min-w-0 space-y-4">
      <header className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 shadow-sm">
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
        <p role="status" aria-live="polite" aria-atomic="true" className="text-sm">{saveStatus}</p>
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
        Blind Review: Model and provider identities are hidden during evaluation to reduce potential bias. Evaluate the response using the published rubric and the evidence presented. Your scores and comments will be recorded with your submission.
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
          className="rounded border px-4 py-2 aria-selected:border-purple-700 aria-selected:font-bold"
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
          className="rounded border px-4 py-2 aria-selected:border-purple-700 aria-selected:font-bold"
          onClick={() => setActiveTab('rubric')}
          onKeyDown={(event) => tabKeyDown(event, 'rubric')}
        >
          Rubric
        </button>
      </div>
      <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
        <div
          id="evaluation-response-panel"
          role={mobilePanels ? 'tabpanel' : 'region'}
          aria-labelledby={mobilePanels ? 'evaluation-response-tab' : 'evaluation-response-heading'}
          tabIndex={mobilePanels ? 0 : undefined}
          className={`${activeTab === 'response' ? '' : 'hidden'} min-w-0 space-y-4 md:block`}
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
            <h2 id="evaluation-response-heading" className="font-bold">Response</h2>
            <pre className="whitespace-pre-wrap break-words">
              {detail.response_text}
            </pre>
          </article>
        </div>
        <div
          id="evaluation-rubric-panel"
          role={mobilePanels ? 'tabpanel' : 'region'}
          aria-labelledby={mobilePanels ? 'evaluation-rubric-tab' : 'evaluation-rubric-heading'}
          tabIndex={mobilePanels ? 0 : undefined}
          className={`${activeTab === 'rubric' ? '' : 'hidden'} min-w-0 md:block`}
        >
          {detail.status === 'submitted' && <p role="status">Weighted total: {total == null ? '—' : `${total}%`}</p>}
          {detail.status !== 'submitted' && missingRequired.length > 0 && <p role="status">Complete before review: {missingRequired.map((criterion) => criterion.label).join(', ')}.</p>}
          {detail.status === 'submitted' && total == null && <p>Weighted total unavailable for this rubric version.</p>}
          {detail.status === 'submitted' ? (
            <p role="status">Evaluation submitted.</p>
          ) : (
            <div className="panel min-w-0 space-y-4 p-4">
              <h2 id="evaluation-rubric-heading" className="font-bold">Rubric</h2>
              {detail.criteria.map((criterion) => (
                <div className="block" key={criterion.key}>
                  <strong id={`criterion-${criterion.key}`}>{criterion.label}</strong>
                  <span> · {criterion.weight}% · {criterion.required ? 'Required' : 'Optional'}</span>
                  {criterion.guidance && <p>{criterion.guidance}</p>}
                  {criterion.kind === 'numeric' && criterion.scale && <p>Scale: {criterion.scale.min} to {criterion.scale.max}</p>}
                  {criterion.kind === 'labeled' && criterion.options?.some((option) => option.description) &&
                    <ul>{criterion.options.map((option) => <li key={option.id}>{option.label}: {option.description}</li>)}</ul>}
                  {criterion.kind === 'numeric' && criterion.scale && !criterion.allow_na && !criterion.allow_unable &&
                   (criterion.scale.max - criterion.scale.min) / criterion.scale.step <= 5 ? (
                    <fieldset className="mt-2 flex flex-wrap gap-3" aria-describedby={missingRequired.includes(criterion) ? `criterion-error-${criterion.key}` : undefined}>
                      <legend>{criterion.label} score · {criterion.weight}% weight · {criterion.scale.min} to {criterion.scale.max}{criterion.required ? ' · Required' : ''}</legend>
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
                    aria-describedby={`criterion-description-${criterion.key}${missingRequired.includes(criterion) ? ` criterion-error-${criterion.key}` : ''}`}
                    aria-required={criterion.required}
                    aria-invalid={missingRequired.includes(criterion)}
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
                  <p id={`criterion-description-${criterion.key}`} className="sr-only">{criterion.weight}% weight. {criterion.required ? 'Required.' : 'Optional.'} {criterion.kind === 'numeric' && criterion.scale ? `Range ${criterion.scale.min} to ${criterion.scale.max}, step ${criterion.scale.step}.` : ''} {criterion.kind === 'labeled' ? criterion.options?.map((option) => `${option.label}${option.description ? `: ${option.description}` : ''}`).join('. ') : ''}</p>
                  {missingRequired.includes(criterion) && <p id={`criterion-error-${criterion.key}`} className="text-sm">{!scores[criterion.key] ? 'Choose a score.' : 'Enter a rationale.'}</p>}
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
              {error && !conflict && <p role="alert">{error} <button className="underline" onClick={() => void reload()}>Check server state</button></p>}
            </div>
          )}
        </div>
      </div>
      {conflict && <div role="dialog" aria-modal="true" aria-labelledby="conflict-title" aria-describedby="conflict-description" onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); closeConflict(); }
        if (event.key === 'Tab') {
          const controls = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('textarea, button:not(:disabled)');
          if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
          else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
        }
      }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="max-h-[calc(100dvh-2rem)] w-full max-w-xl space-y-3 overflow-y-auto rounded bg-[var(--panel)] p-4">
          <h2 id="conflict-title" className="text-xl font-bold">Revision conflict</h2>
          <p id="conflict-description">{error} Your edits remain in the form. Copy them below before loading the server version.</p>
          <label className="block">Unsaved changes to copy
            <textarea ref={conflictCopyRef} readOnly className="mt-1 h-40 w-full rounded border p-2" value={conflictCopy} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="rounded border p-2" onClick={closeConflict}>Keep editing</button>
            <button className="rounded border p-2" onClick={() => void reload()}>Reload server version</button>
          </div>
        </div>
      </div>}
      {detail.status !== 'submitted' && (
        <footer className="flex flex-wrap gap-2 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3 shadow-sm">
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
            onClick={startReview}
          >
            Review submission
          </button>
        </footer>
      )}
    </section>
  );
}
