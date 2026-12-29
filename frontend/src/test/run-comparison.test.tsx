import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RunComparison } from '../components/run-comparison';
import { experimentRequest } from '../lib/experiment-api';

vi.mock('../lib/experiment-api', () => ({ experimentRequest: vi.fn() }));
const request = vi.mocked(experimentRequest);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('shows distinct missing states and page-level compatibility', async () => {
  request.mockImplementation(async (_tenant, _resource, path) => {
    if (path?.endsWith('/items?limit=25&offset=0'))
      return {
        items: [
          {
            run_item_id: 'item',
            dataset_item_id: 'source',
            ordinal: 0,
            prompt: 'Prompt',
          },
        ],
        total: 1,
        limit: 25,
        offset: 0,
      };
    const comparison = {
      run_id: 'run',
      run_status: 'running',
      run_item_id: 'item',
      dataset_item_id: 'source',
      ordinal: 0,
      prompt: 'Prompt',
      context: null,
      reference_response: null,
      columns: [
        {
          run_model_id: 'a',
          experiment_model_id: 'a',
          provider_configuration_id: null,
          provider_name: 'Provider',
          model_name: 'A',
          parameters: { temperature: 0.2 },
          response_id: null,
          execution_state: 'not_recorded',
          response_text: null,
          attempt_count: null,
          input_tokens: null,
          output_tokens: null,
          total_tokens: null,
          latency_ms: null,
          metric_availability: {
            input_tokens: 'pending',
            output_tokens: 'pending',
            total_tokens: 'pending',
            latency_ms: 'pending',
          },
          error_code: null,
          error_message: null,
          evaluation_state: 'not_assigned',
          evaluations: [],
        },
        {
          run_model_id: 'b',
          experiment_model_id: 'b',
          provider_configuration_id: null,
          provider_name: 'Provider',
          model_name: 'B',
          parameters: {},
          response_id: 'response',
          execution_state: 'completed',
          response_text: 'Answer',
          attempt_count: 1,
          input_tokens: 5,
          output_tokens: 2,
          total_tokens: 7,
          latency_ms: 18,
          metric_availability: {
            input_tokens: 'recorded',
            output_tokens: 'recorded',
            total_tokens: 'recorded',
            latency_ms: 'recorded',
          },
          error_code: null,
          error_message: null,
          evaluation_state: 'awaiting_evaluation',
          evaluations: [],
        },
      ],
      page_score_comparison_state: 'insufficient_scores',
      scored_column_count: 0,
      evaluation_count: 0,
      total: 3,
      limit: 10,
      offset: 0,
    };
    comparison.columns.push({
      ...comparison.columns[1],
      run_model_id: 'c',
      model_name: 'C',
    });
    return comparison;
  });
  render(
    <RunComparison
      tenantId="tenant"
      experimentId="experiment"
      runId="run"
      experimentName="Trial"
      datasetName="Dataset"
    />,
  );
  expect(await screen.findByText('Execution: Awaiting execution')).toBeTruthy();
  expect(screen.getByText('Evaluation: Not assigned')).toBeTruthy();
  expect(screen.getByText('Evaluation: Awaiting evaluation')).toBeTruthy();
  expect(screen.getByText('Latency: 18 ms')).toBeTruthy();
  expect(screen.getByText('Input tokens: Pending')).toBeTruthy();
  const cards = screen.getAllByRole('article');
  expect(cards[0].className).toContain('min-w-0');
  expect(
    screen.getByRole('group', { name: 'Model response columns' }).className,
  ).toContain('lg:grid-cols-2');
  expect(screen.queryByText(/Visible score comparison/)).toBeNull();
  expect(
    screen.getByLabelText('Model 1').querySelector('option[value="b"]'),
  ).toBeNull();
  fireEvent.click(cards[0].querySelector('summary')!);
  expect(cards[0].querySelector('details')?.open).toBe(true);
  expect(screen.getByText('temperature')).toBeTruthy();
  expect(screen.getByText('0.2')).toBeTruthy();
  expect(screen.getAllByRole('article')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('Model 1'), {
    target: { value: 'c' },
  });
  const articles = screen.getAllByRole('article');
  expect(articles).toHaveLength(2);
  expect(articles.map((article) => article.textContent)).toEqual([
    expect.stringContaining('Provider B'),
    expect.stringContaining('Provider C'),
  ]);
  fireEvent.change(screen.getByLabelText('Model 2'), {
    target: { value: 'a' },
  });
  expect(
    screen.getAllByRole('article').map((article) => article.textContent),
  ).toEqual([
    expect.stringContaining('Provider A'),
    expect.stringContaining('Provider C'),
  ]);
  expect(screen.queryByText(/Visible score comparison/)).toBeNull();
});

it('shows one full-width model and keeps item pagination working', async () => {
  const column = {
    run_model_id: 'only-model',
    experiment_model_id: 'model',
    provider_configuration_id: 'configuration',
    provider_name: 'Provider',
    model_name: 'Solo',
    parameters: { max_output_tokens: 100 },
    response_id: null,
    execution_state: 'pending',
    response_text: null,
    attempt_count: null,
    input_tokens: null,
    output_tokens: null,
    total_tokens: null,
    latency_ms: null,
    metric_availability: {
      input_tokens: 'pending',
      output_tokens: 'pending',
      total_tokens: 'pending',
      latency_ms: 'pending',
    },
    error_code: null,
    error_message: null,
    evaluation_state: 'not_assigned',
    evaluations: [],
  };
  request.mockImplementation(async (_tenant, _resource, path) => {
    if (path?.includes('/items?')) {
      const secondPage = path.includes('offset=25');
      return {
        items: (secondPage
          ? [25]
          : Array.from({ length: 25 }, (_, i) => i)
        ).map((i) => ({
          run_item_id: `item-${i}`,
          dataset_item_id: `source-${i}`,
          ordinal: i,
          prompt: `Prompt ${i}`,
        })),
        total: 26,
        limit: 25,
        offset: secondPage ? 25 : 0,
      };
    }
    const secondPage = path?.includes('item-25');
    return {
      run_id: 'run',
      run_status: secondPage ? 'failed' : 'running',
      run_item_id: secondPage ? 'item-25' : 'item-0',
      dataset_item_id: secondPage ? 'source-25' : 'source-0',
      ordinal: secondPage ? 25 : 0,
      prompt: secondPage ? 'Prompt 25' : 'Prompt 0',
      context: 'Shared context',
      reference_response: 'Expected answer',
      columns: [
        {
          ...column,
          execution_state: secondPage ? 'failed' : 'pending',
          error_code: secondPage ? 'timeout' : null,
          error_message: secondPage ? 'Execution timed out.' : null,
          metric_availability: secondPage
            ? {
                input_tokens: 'unavailable',
                output_tokens: 'unavailable',
                total_tokens: 'unavailable',
                latency_ms: 'unavailable',
              }
            : column.metric_availability,
        },
      ],
      page_score_comparison_state: 'insufficient_scores',
      scored_column_count: 0,
      evaluation_count: 0,
      total: 1,
      limit: 10,
      offset: 0,
    };
  });
  render(
    <RunComparison
      tenantId="tenant"
      experimentId="experiment"
      runId="run"
      experimentName="Trial"
      datasetName="Dataset"
    />,
  );
  expect(await screen.findByText('Execution: Pending')).toBeTruthy();
  expect(
    screen.getByText(/Side-by-side comparison requires at least two/),
  ).toBeTruthy();
  expect(
    screen.getByRole('group', { name: 'Model response columns' }).className,
  ).toContain('grid-cols-1');
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.queryByLabelText('Model 1')).toBeNull();
  expect(screen.getByText('Awaiting response.')).toBeTruthy();
  expect(screen.getByText('Shared context')).toBeTruthy();
  expect(screen.getByText('Expected answer')).toBeTruthy();
  expect(
    (
      screen.getByRole('button', {
        name: 'Previous items',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Next items' }));
  expect(await screen.findByText('Execution: Failed')).toBeTruthy();
  expect(screen.getByText('Dataset · Item 26')).toBeTruthy();
  expect(screen.getByText('Latency: Unavailable')).toBeTruthy();
  expect(screen.getByText(/Execution timed out/)).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Next items' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole('button', {
        name: 'Previous items',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});

it('shows a score comparison only for compatible submitted scores', async () => {
  const makeColumn = (id: string, version: string) => ({
    run_model_id: id,
    experiment_model_id: id,
    provider_configuration_id: null,
    provider_name: 'Provider',
    model_name: id,
    parameters: {},
    response_id: id,
    execution_state: 'completed',
    response_text: `Answer ${id}`,
    attempt_count: 1,
    input_tokens: 0,
    output_tokens: null,
    total_tokens: null,
    latency_ms: null,
    metric_availability: {
      input_tokens: 'recorded',
      output_tokens: 'unavailable',
      total_tokens: 'unavailable',
      latency_ms: 'unavailable',
    },
    error_code: null,
    error_message: null,
    evaluation_state: 'evaluated',
    evaluations: [
      {
        submission_id: id,
        rubric_version_id: version,
        rubric_version: 1,
        rubric_name: 'Quality',
        criteria: [
          {
            key: 'quality',
            label: 'Quality',
            kind: 'numeric',
            weight: 100,
            scale: { min: 1, max: 5, step: 1 },
          },
        ],
        scores: [{ criterion_key: 'quality', value: 4 }],
      },
    ],
  });
  request.mockImplementation(async (_tenant, _resource, path) =>
    path?.includes('/items?')
      ? {
          items: [
            {
              run_item_id: 'item',
              dataset_item_id: 'source',
              ordinal: 0,
              prompt: 'Prompt',
            },
          ],
          total: 1,
          limit: 25,
          offset: 0,
        }
      : {
          run_id: 'run',
          run_status: 'completed',
          run_item_id: 'item',
          dataset_item_id: 'source',
          ordinal: 0,
          prompt: 'Prompt',
          context: null,
          reference_response: null,
          columns: [
            makeColumn('a', 'v1'),
            makeColumn('b', 'v1'),
            makeColumn('c', 'v2'),
          ],
          page_score_comparison_state: 'not_directly_comparable',
          scored_column_count: 3,
          evaluation_count: 3,
          total: 3,
          limit: 10,
          offset: 0,
        },
  );
  render(
    <RunComparison
      tenantId="tenant"
      experimentId="experiment"
      runId="run"
      experimentName="Trial"
      datasetName="Dataset"
    />,
  );
  expect(
    await screen.findByText('Visible score comparison: Same rubric version.'),
  ).toBeTruthy();
  expect(screen.getAllByText('Quality (100%): 4 / 5')).toHaveLength(2);
  expect(screen.getAllByText('Input tokens: 0 tokens')).toHaveLength(2);
  fireEvent.change(screen.getByLabelText('Model 2'), {
    target: { value: 'c' },
  });
  expect(screen.queryByText(/Visible score comparison/)).toBeNull();
  expect(
    screen.getByText('Submitted scores use different rubric versions.'),
  ).toBeTruthy();
});

it('shows an empty run item without response columns', async () => {
  request.mockImplementation(async (_tenant, _resource, path) =>
    path?.includes('/items?')
      ? {
          items: [
            {
              run_item_id: 'item',
              dataset_item_id: 'source',
              ordinal: 0,
              prompt: 'Prompt',
            },
          ],
          total: 1,
          limit: 25,
          offset: 0,
        }
      : {
          run_id: 'run',
          run_status: 'completed',
          run_item_id: 'item',
          dataset_item_id: 'source',
          ordinal: 0,
          prompt: 'Prompt',
          context: null,
          reference_response: null,
          columns: [],
          page_score_comparison_state: 'insufficient_scores',
          scored_column_count: 0,
          evaluation_count: 0,
          total: 0,
          limit: 10,
          offset: 0,
        },
  );
  render(
    <RunComparison
      tenantId="tenant"
      experimentId="experiment"
      runId="run"
      experimentName="Trial"
      datasetName="Dataset"
    />,
  );
  expect(
    await screen.findByText(
      'No model combinations are available for this run item.',
    ),
  ).toBeTruthy();
  expect(screen.queryAllByRole('article')).toHaveLength(0);
});
