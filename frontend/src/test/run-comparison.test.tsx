import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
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
    return {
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
          response_id: null,
          execution_state: 'not_recorded',
          response_text: null,
          attempt_count: null,
          input_tokens: null,
          output_tokens: null,
          total_tokens: null,
          latency_ms: null,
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
          response_id: 'response',
          execution_state: 'completed',
          response_text: 'Answer',
          attempt_count: 1,
          input_tokens: 5,
          output_tokens: 2,
          total_tokens: 7,
          latency_ms: 18,
          error_code: null,
          error_message: null,
          evaluation_state: 'awaiting_evaluation',
          evaluations: [],
        },
      ],
      page_score_comparison_state: 'insufficient_scores',
      scored_column_count: 0,
      evaluation_count: 0,
      total: 2,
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
  expect(await screen.findByText('Execution: No response recorded')).toBeTruthy();
  expect(screen.getByText('Evaluation: Not assigned')).toBeTruthy();
  expect(screen.getByText('Evaluation: Awaiting evaluation')).toBeTruthy();
  expect(screen.getByText('Latency: 18 ms')).toBeTruthy();
  expect(
    screen.getByText(/Visible score comparison: Insufficient scores/),
  ).toBeTruthy();
});
