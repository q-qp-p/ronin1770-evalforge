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
const metric = (value: number | null, unit: string) =>
  value === null ? 'Not recorded' : `${value} ${unit}`;
type Criterion =
  RunItemComparison['columns'][number]['evaluations'][number]['criteria'][number];
type Score =
  RunItemComparison['columns'][number]['evaluations'][number]['scores'][number];
const scoreLabel = (criterion: Criterion, score: Score | undefined) => {
  if (!score) return 'Not recorded';
  if (score.selected_option_id) {
    return (
      criterion.options?.find((option) => option.id === score.selected_option_id)
        ?.label ?? 'Option unavailable'
    );
  }
  return score.value == null ? 'Not recorded' : String(score.value);
};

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
    setComparisonError('');
  };
  const changeItemPage = (offset: number) => {
    setItems(null);
    setSelectedItem('');
    setComparison(null);
    setComparisonError('');
    setItemError('');
    setColumnOffset(0);
    setItemOffset(offset);
  };

  return (
    <section className="space-y-4" aria-label="Run comparison workspace">
      <div>
        <h5 className="text-lg font-semibold">Compare responses</h5>
        <p>
          {experimentName} · Run {runId} · {datasetName} · Read only
        </p>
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
          <div>
            <p className="font-semibold">Item {comparison.ordinal + 1}</p>
            <pre className="whitespace-pre-wrap break-words">
              {comparison.prompt}
            </pre>
            {comparison.context && <p>Context: {comparison.context}</p>}
            {comparison.reference_response && (
              <p>Reference: {comparison.reference_response}</p>
            )}
          </div>
          <p role="status">
            Visible score comparison:{' '}
            {comparison.page_score_comparison_state === 'comparable'
              ? 'Same rubric version'
              : comparison.page_score_comparison_state ===
                  'not_directly_comparable'
                ? 'Not directly comparable: rubric versions differ'
                : 'Insufficient scores from distinct model columns'}
            .
          </p>
          {comparison.columns.length < 2 && (
            <p>Choose a page with at least two models to compare responses.</p>
          )}
          <div className="overflow-x-auto">
            <div
              className="flex min-w-max gap-3"
              role="group"
              aria-label="Model response columns"
            >
              {comparison.columns.map((column) => (
                <article
                  key={column.run_model_id}
                  className="panel w-80 shrink-0 space-y-3 p-4"
                >
                  <h6 className="font-semibold">
                    {column.provider_name} {column.model_name}
                  </h6>
                  <p className="break-all text-xs">
                    Run model: {column.run_model_id}
                  </p>
                  {column.provider_configuration_id && (
                    <p className="break-all text-xs">
                      Configuration: {column.provider_configuration_id}
                    </p>
                  )}
                  <p>Execution: {executionLabel[column.execution_state]}</p>
                  {column.response_text && (
                    <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words">
                      {column.response_text}
                    </pre>
                  )}
                  {column.execution_state === 'failed' &&
                    column.error_message && (
                      <p role="alert">
                        {column.error_code}: {column.error_message}
                      </p>
                    )}
                  <div>
                    <p>Latency: {metric(column.latency_ms, 'ms')}</p>
                    <p>Input tokens: {metric(column.input_tokens, 'tokens')}</p>
                    <p>
                      Output tokens: {metric(column.output_tokens, 'tokens')}
                    </p>
                    <p>
                      Attempts: {column.attempt_count ?? 'No response recorded'}
                    </p>
                  </div>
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
