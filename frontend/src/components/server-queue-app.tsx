'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { evaluationRequest, type Page, type QueueItem } from '@/lib/evaluation-api';
import { ApiError, errorMessage } from '@/lib/api';

type Summary = {
  assigned: number;
  submitted: number;
  in_progress: number;
  remaining: number;
  next_task: { task_id: string; action: 'start' | 'resume' } | null;
};
type Status = '' | 'pending' | 'in_progress' | 'submitted';

export function ServerQueueApp({ tenantId }: { tenantId: string }) {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Status>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');

  const load = useCallback(async (next?: string | null, signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '25' });
      if (status) params.set('status', status);
      if (query) params.set('search', query);
      if (next) params.set('cursor', next);
      const [page, counts] = await Promise.all([
        evaluationRequest<Page<QueueItem>>(tenantId, `evaluation-queue/tasks?${params}`, { signal }),
        evaluationRequest<Summary>(tenantId, 'evaluation-queue/summary', { signal }),
      ]);
      if (signal?.aborted) return;
      setItems((previous) => next ? [...previous, ...page.items] : page.items);
      setCursor(page.next_cursor);
      setSummary(counts);
      setForbidden(false);
    } catch (cause) {
      if (signal?.aborted) return;
      setForbidden(cause instanceof ApiError && cause.kind === 'forbidden');
      setError(errorMessage(cause));
      setItems([]);
      setCursor(null);
      setSummary(null);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [tenantId, status, query]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(null, controller.signal));
    return () => controller.abort();
  }, [load]);

  const base = `/t/${encodeURIComponent(tenantId)}`;
  const progress = summary && summary.assigned > 0
    ? Math.round(summary.submitted / summary.assigned * 100) : 0;
  const next = summary?.next_task;
  const taskHref = (item: QueueItem) => item.status === 'submitted' && item.submission_id
    ? `${base}/evaluations/history/${encodeURIComponent(item.submission_id)}`
    : `${base}/evaluation/${encodeURIComponent(item.task_id)}`;

  return (
    <section className="space-y-5" aria-busy={loading}>
      <h1 className="text-2xl font-bold">My evaluation queue</h1>
      <p className="text-sm">Blind Review: Model and provider identities are hidden during evaluation to reduce potential bias. Evaluate the response using the published rubric and the evidence presented. Your scores and comments will be recorded with your submission.</p>
      {summary && (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([
              ['Assigned', summary.assigned],
              ['Submitted', summary.submitted],
              ['In Progress', summary.in_progress],
              ['Remaining', summary.remaining],
            ] as const).map(([label, value]) => (
              <div className="panel p-3" key={label}><dt className="text-sm">{label}</dt><dd className="text-2xl font-bold">{value}</dd></div>
            ))}
          </dl>
          <div role="progressbar" aria-label="Evaluation progress" aria-valuenow={summary.submitted} aria-valuemin={0} aria-valuemax={summary.assigned || 1} aria-valuetext={`${summary.submitted} of ${summary.assigned} submitted`} className="h-3 overflow-hidden rounded bg-slate-200">
            <div className="h-full bg-purple-700" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-sm">{progress}% submitted</p>
          {next && <Link className="inline-block rounded bg-purple-700 px-5 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-700" href={`${base}/evaluation/${encodeURIComponent(next.task_id)}`}>{next.action === 'resume' ? 'Resume next task' : 'Start next task'}</Link>}
        </div>
      )}
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); }} role="search">
        <label className="block">Search tasks
          <input className="mt-1 block rounded border p-2" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <button className="rounded border px-4 py-2" type="submit">Search</button>
        <label className="block">Status
          <select className="mt-1 block rounded border p-2" value={status} onChange={(event) => setStatus(event.target.value as Status)}>
            <option value="">All</option><option value="pending">Pending</option><option value="in_progress">In progress</option><option value="submitted">Submitted</option>
          </select>
        </label>
      </form>
      {loading && <p role="status">Loading evaluation queue…</p>}
      {error && <div role="alert"><p>{error}</p>{!forbidden && <button className="underline" onClick={() => void load()}>Retry</button>}</div>}
      {!loading && !error && !items.length && <p>{status || query ? 'No tasks match these filters.' : 'No assigned responses.'}</p>}
      {!!items.length && <>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full text-left"><caption className="sr-only">Assigned evaluation tasks</caption><thead><tr><th scope="col" className="p-3">Task</th><th scope="col" className="p-3">Batch</th><th scope="col" className="p-3">Rubric</th><th scope="col" className="p-3">Status</th><th scope="col" className="p-3">Action</th></tr></thead><tbody>
            {items.map((item) => <tr className="border-t" key={item.task_id}><th scope="row" className="p-3">{item.neutral_label}</th><td className="p-3">{item.batch_label}</td><td className="p-3">{item.rubric.name} v{item.rubric.version}</td><td className="p-3">{item.status.replace('_', ' ')}</td><td className="p-3">{item.status === 'submitted' && !item.submission_id ? <span role="alert">Submitted review unavailable</span> : <Link className="font-semibold text-purple-700 underline" href={taskHref(item)}>{item.status === 'submitted' ? 'View Submitted' : item.status === 'in_progress' ? 'Resume' : 'Start'} <span className="sr-only">{item.neutral_label}</span></Link>}</td></tr>)}
          </tbody></table>
        </div>
        <div className="space-y-3 sm:hidden">{items.map((item) => <article className="panel space-y-2 p-4" key={item.task_id}><h2 className="font-bold">{item.neutral_label}</h2><p>{item.batch_label}</p><p>{item.rubric.name} v{item.rubric.version} · {item.status.replace('_', ' ')}</p>{item.status === 'submitted' && !item.submission_id ? <p role="alert">Submitted review unavailable</p> : <Link className="inline-block font-semibold text-purple-700 underline" href={taskHref(item)}>{item.status === 'submitted' ? 'View Submitted' : item.status === 'in_progress' ? 'Resume' : 'Start'} {item.neutral_label}</Link>}</article>)}</div>
      </>}
      {cursor && !error && <button className="rounded border p-2" disabled={loading} onClick={() => void load(cursor)}>Load more</button>}
    </section>
  );
}
