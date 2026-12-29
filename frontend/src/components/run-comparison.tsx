'use client';

import { useEffect, useState } from 'react';
import { errorMessage } from '@/lib/api';
import {
  experimentRequest,
  type RunItemComparison,
  type RunItemPage,
} from '@/lib/experiment-api';

const button =
  'rounded border border-[var(--border)] px-3 py-2 disabled:opacity-50';
const executionLabel = {
  not_recorded: 'No response recorded',
  pending: 'Pending',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
};
const evaluationLabel = {
  not_assigned: 'Not assigned',
  awaiting_evaluation: 'Awaiting evaluation',
  evaluated: 'Evaluated',
};
const metric = (
  value: number | null,
  unit: string,
  availability: 'recorded' | 'pending' | 'unavailable' | 'not_applicable',
) =>
  value !== null
    ? `${value} ${unit}`
    : {
        recorded: 'Not recorded',
        pending: 'Pending',
        unavailable: 'Unavailable',
        not_applicable: 'N/A',
      }[availability];
type Criterion =
  RunItemComparison['columns'][number]['evaluations'][number]['criteria'][number];
type Score =
  RunItemComparison['columns'][number]['evaluations'][number]['scores'][number];
const scoreLabel = (criterion: Criterion, score: Score | undefined) => {
  if (!score) return 'Not recorded';
  if (score.selected_option_id) {
    return (
      criterion.options?.find(
        (option) => option.id === score.selected_option_id,
      )?.label ?? 'Option unavailable'
    );
  }
  return score.value == null ? 'Not recorded' : String(score.value);
};
const visibleScoreState = (columns: RunItemComparison['columns']) => {
  const scored = columns.filter((column) => column.evaluations.length > 0);
  if (scored.length < 2) return 'insufficient_scores';
  const versions = new Set(
    scored.flatMap((column) =>
      column.evaluations.map((evaluation) => evaluation.rubric_version_id),
    ),
  );
  return versions.size === 1 ? 'comparable' : 'not_directly_comparable';
};
const parameterLabel = (key: string) =>
  key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
const parameterValue = (value: unknown) =>
  typeof value === 'string' ? value : JSON.stringify(value);

export function RunComparison({
  tenantId,
  experimentId,
  runId,
  experimentName,
  datasetName,
}: {
  tenantId: string;
  experimentId: string;
  runId: string;
  experimentName: string;
  datasetName: string;
}) {
  const path = `/${encodeURIComponent(experimentId)}/runs/${encodeURIComponent(runId)}/items`;
  const [itemOffset, setItemOffset] = useState(0);
  const [columnOffset, setColumnOffset] = useState(0);
  const [selectedItem, setSelectedItem] = useState('');
  const [items, setItems] = useState<RunItemPage | null>(null);
  const [comparison, setComparison] = useState<RunItemComparison | null>(null);
  const [selectedModels, setSelectedModels] = useState<[string, string]>([
    '',
    '',
  ]);
  const [itemError, setItemError] = useState('');
  const [comparisonError, setComparisonError] = useState('');

  useEffect(() => {
    let active = true;
    void experimentRequest<RunItemPage>(
      tenantId,
      'experiments',
      `${path}?limit=25&offset=${itemOffset}`,
    )
      .then((page) => {
        if (!active) return;
        setItems(page);
        setItemError('');
        setSelectedItem((current) =>
          page.items.some((item) => item.run_item_id === current)
            ? current
            : (page.items[0]?.run_item_id ?? ''),
        );
      })
      .catch((cause) => {
        if (active) setItemError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [tenantId, path, itemOffset]);

  useEffect(() => {
    if (!selectedItem) return;
    let active = true;
    void experimentRequest<RunItemComparison>(
      tenantId,
      'experiments',
      `${path}/${encodeURIComponent(selectedItem)}/comparison?limit=10&offset=${columnOffset}`,
    )
      .then((result) => {
        if (!active) return;
        setComparison(result);
        setSelectedModels((current) => {
          const ids = result.columns.map((column) => column.run_model_id);
          const first = ids.includes(current[0]) ? current[0] : (ids[0] ?? '');
          const second =
            ids.includes(current[1]) && current[1] !== first
              ? current[1]
              : (ids.find((id) => id !== first) ?? '');
          return [first, second];
        });
        setComparisonError('');
      })
      .catch((cause) => {
        if (active) setComparisonError(errorMessage(cause));
      });
    return () => {
      active = false;
    };
  }, [tenantId, path, selectedItem, columnOffset]);

  const selectItem = (id: string) => {
    setSelectedItem(id);
    setColumnOffset(0);
    setComparison(null);
    setSelectedModels(['', '']);
    setComparisonError('');
  };
  const changeItemPage = (offset: number) => {
    setItems(null);
    setSelectedItem('');
    setComparison(null);
    setSelectedModels(['', '']);
    setComparisonError('');
    setItemError('');
    setColumnOffset(0);
    setItemOffset(offset);
  };
  const visibleColumns =
    comparison?.columns.filter((column) =>
      selectedModels.includes(column.run_model_id),
    ) ?? [];
  const scoreState = visibleScoreState(visibleColumns);
  const singleModel = comparison?.total === 1;

  return (
    <section className="space-y-4" aria-label="Run comparison workspace">
      <div>
        <h5 className="text-lg font-semibold">Compare responses</h5>
        <p>
          {experimentName} · {datasetName} · Read only
        </p>
        <p>Run status: {comparison?.run_status ?? 'Loading'}</p>
      </div>
      {itemError && <p role="alert">{itemError}</p>}
      {!items && !itemError && <p role="status">Loading dataset items…</p>}
      {items && items.total === 0 && <p>No dataset items in this run.</p>}
      {items && (
        <div className="space-y-2">
          <label className="block">
            Dataset item
            <select
              className="ml-2 rounded border border-[var(--border)]"
              value={selectedItem}
              onChange={(event) => selectItem(event.target.value)}
            >
              {items.items.map((item) => (
                <option key={item.run_item_id} value={item.run_item_id}>
                  Item {item.ordinal + 1}: {item.prompt.slice(0, 80)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button
              className={button}
              disabled={itemOffset === 0}
              onClick={() => changeItemPage(Math.max(0, itemOffset - 25))}
            >
              Previous items
            </button>
            <button
              className={button}
              disabled={itemOffset + 25 >= items.total}
              onClick={() => changeItemPage(itemOffset + 25)}
            >
              Next items
            </button>
          </div>
        </div>
      )}
      {comparisonError && <p role="alert">{comparisonError}</p>}
      {selectedItem && !comparison && !comparisonError && (
        <p role="status">Loading comparison…</p>
      )}
      {comparison && comparison.run_item_id === selectedItem && (
        <>
          <div
            className="panel space-y-3 p-4"
            aria-label="Dataset item context"
          >
            <h6 className="font-semibold">
              {datasetName} · Item {comparison.ordinal + 1}
            </h6>
            <div>
              <p className="text-sm font-medium">Prompt</p>
              <p className="whitespace-pre-wrap break-words">
                {comparison.prompt}
              </p>
            </div>
            {comparison.context && (
              <div>
                <p className="text-sm font-medium">Context</p>
                <p className="whitespace-pre-wrap break-words">
                  {comparison.context}
                </p>
              </div>
            )}
            {comparison.reference_response && (
              <div>
                <p className="text-sm font-medium">Reference</p>
                <p className="whitespace-pre-wrap break-words">
                  {comparison.reference_response}
                </p>
              </div>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer">Technical details</summary>
              <p className="break-all">Run: {runId}</p>
              <p className="break-all">Run item: {comparison.run_item_id}</p>
              <p className="break-all">
                Dataset item: {comparison.dataset_item_id}
              </p>
            </details>
          </div>
          {scoreState === 'comparable' && (
            <p role="status">Visible score comparison: Same rubric version.</p>
          )}
          {scoreState === 'not_directly_comparable' && (
            <p role="status">Submitted scores use different rubric versions.</p>
          )}
          {comparison.total === 0 && (
            <p role="status">
              No model combinations are available for this run item.
            </p>
          )}
          {singleModel && (
            <p role="status">
              Only one model combination is available. Side-by-side comparison
              requires at least two model combinations.
            </p>
          )}
          {comparison.total > 1 && comparison.columns.length === 1 && (
            <p role="status">
              This model page contains one combination. Use the model page
              controls to view others.
            </p>
          )}
          {comparison.columns.length >= 2 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {([0, 1] as const).map((position) => (
                <label key={position}>
                  Model {position + 1}
                  <select
                    className="ml-2 rounded border border-[var(--border)]"
                    aria-label={`Model ${position + 1}`}
                    value={selectedModels[position]}
                    onChange={(event) =>
                      setSelectedModels((current) => {
                        const next: [string, string] = [...current];
                        next[position] = event.target.value;
                        return next;
                      })
                    }
                  >
                    {comparison.columns
                      .filter(
                        (column) =>
                          column.run_model_id === selectedModels[position] ||
                          column.run_model_id !== selectedModels[1 - position],
                      )
                      .map((column) => (
                        <option
                          key={column.run_model_id}
                          value={column.run_model_id}
                        >
                          {column.provider_name} {column.model_name}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <div>
            <div
              className={`grid gap-4 ${singleModel ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-2'}`}
              role="group"
              aria-label="Model response columns"
            >
              {visibleColumns.map((column) => (
                <article
                  key={column.run_model_id}
                  className="panel min-w-0 space-y-4 p-4"
                >
                  <h6 className="text-lg font-semibold">
                    {column.provider_name} {column.model_name}
                  </h6>
                  <p>
                    Execution:{' '}
                    {column.execution_state === 'not_recorded' &&
                    (comparison.run_status === 'pending' ||
                      comparison.run_status === 'running')
                      ? 'Awaiting execution'
                      : executionLabel[column.execution_state]}
                  </p>
                  {column.response_text !== null ? (
                    <p className="max-h-96 overflow-auto whitespace-pre-wrap break-words leading-relaxed">
                      {column.response_text}
                    </p>
                  ) : (
                    <p className="text-sm">
                      {column.execution_state === 'failed'
                        ? 'No response was recorded after this execution failed.'
                        : column.execution_state === 'running'
                          ? 'Response in progress.'
                          : column.execution_state === 'pending' ||
                              comparison.run_status === 'pending' ||
                              comparison.run_status === 'running'
                            ? 'Awaiting response.'
                            : 'No response recorded.'}
                    </p>
                  )}
                  {column.execution_state === 'failed' &&
                    column.error_message && (
                      <p role="alert">
                        {column.error_code}: {column.error_message}
                      </p>
                    )}
                  <div>
                    <p>
                      Latency:{' '}
                      {metric(
                        column.latency_ms,
                        'ms',
                        column.metric_availability.latency_ms,
                      )}
                    </p>
                    <p>
                      Input tokens:{' '}
                      {metric(
                        column.input_tokens,
                        'tokens',
                        column.metric_availability.input_tokens,
                      )}
                    </p>
                    <p>
                      Output tokens:{' '}
                      {metric(
                        column.output_tokens,
                        'tokens',
                        column.metric_availability.output_tokens,
                      )}
                    </p>
                    <p>
                      Total tokens:{' '}
                      {metric(
                        column.total_tokens,
                        'tokens',
                        column.metric_availability.total_tokens,
                      )}
                    </p>
                  </div>
                  <details className="border-t border-[var(--border)] pt-3 text-sm">
                    <summary className="cursor-pointer">
                      Technical details
                    </summary>
                    <div className="mt-2 space-y-1">
                      <p className="break-all">
                        Run model: {column.run_model_id}
                      </p>
                      <p className="break-all">
                        Experiment model: {column.experiment_model_id}
                      </p>
                      {column.provider_configuration_id && (
                        <p className="break-all">
                          Configuration: {column.provider_configuration_id}
                        </p>
                      )}
                      {column.response_id && (
                        <p className="break-all">
                          Response: {column.response_id}
                        </p>
                      )}
                      <p>Attempts: {column.attempt_count ?? 'Not recorded'}</p>
                      <p className="font-medium">Parameters</p>
                      {Object.entries(column.parameters).length === 0 ? (
                        <p>None recorded</p>
                      ) : (
                        <dl className="space-y-1">
                          {Object.entries(column.parameters).map(
                            ([key, value]) => (
                              <div key={key} className="grid grid-cols-2 gap-2">
                                <dt className="capitalize">
                                  {parameterLabel(key)}
                                </dt>
                                <dd className="break-words">
                                  {parameterValue(value)}
                                </dd>
                              </div>
                            ),
                          )}
                        </dl>
                      )}
                    </div>
                  </details>
                  <div>
                    <p>
                      Evaluation: {evaluationLabel[column.evaluation_state]}
                    </p>
                    {column.evaluations.map((evaluation) => (
                      <div
                        key={evaluation.submission_id}
                        className="mt-2 border-t border-[var(--border)] pt-2"
                      >
                        <p>
                          {evaluation.rubric_name} v{evaluation.rubric_version}
                        </p>
                        {evaluation.criteria.map((criterion) => {
                          const score = evaluation.scores.find(
                            (item) => item.criterion_key === criterion.key,
                          );
                          return (
                            <p key={criterion.key}>
                              {criterion.label} ({criterion.weight}%):{' '}
                              {scoreLabel(criterion, score)}
                              {criterion.scale
                                ? ` / ${criterion.scale.max}`
                                : ''}
                            </p>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              className={button}
              disabled={columnOffset === 0}
              onClick={() => {
                setColumnOffset(Math.max(0, columnOffset - 10));
                setComparison(null);
                setSelectedModels(['', '']);
              }}
            >
              Previous models
            </button>
            <button
              className={button}
              disabled={columnOffset + 10 >= comparison.total}
              onClick={() => {
                setColumnOffset(columnOffset + 10);
                setComparison(null);
                setSelectedModels(['', '']);
              }}
            >
              Next models
            </button>
          </div>
        </>
      )}
    </section>
  );
}
