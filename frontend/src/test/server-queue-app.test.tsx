import { afterEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ServerQueueApp } from '../components/server-queue-app';
import { evaluationRequest } from '../lib/evaluation-api';
import { ApiError } from '../lib/api';

vi.mock('../lib/evaluation-api', () => ({ evaluationRequest: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: { href: string; children: ReactNode }) => <a href={href} {...props}>{children}</a> }));
const request = vi.mocked(evaluationRequest);

afterEach(() => {
  vi.clearAllMocks();
});

const items = [
  { task_id: 'pending', assignment_id: 'batch', batch_label: 'Evaluation batch 12345678', submission_id: null, neutral_label: 'Response A', status: 'pending', rubric: { id: 'rubric', name: 'Quality', version: 2 }, updated_at: '' },
  { task_id: 'draft', assignment_id: 'batch', batch_label: 'Evaluation batch 12345678', submission_id: null, neutral_label: 'Response B', status: 'in_progress', rubric: { id: 'rubric', name: 'Quality', version: 2 }, updated_at: '' },
  { task_id: 'submitted', assignment_id: 'batch', batch_label: 'Evaluation batch 12345678', submission_id: 'submission', neutral_label: 'Response C', status: 'submitted', rubric: { id: 'rubric', name: 'Quality', version: 2 }, updated_at: '' },
];

it('uses full-scope server counts and next task, with accessible actions', async () => {
  request.mockImplementation(async (_tenant, path) => (path.includes('summary')
    ? { assigned: 40, submitted: 10, in_progress: 2, remaining: 30, next_task: { task_id: 'draft', action: 'resume' } }
    : { items, next_cursor: null }) as never);
  render(<ServerQueueApp tenantId="tenant" />);
  expect(screen.getByText('Blind Review: Model and provider identities are hidden during evaluation to reduce potential bias. Evaluate the response using the published rubric and the evidence presented. Your scores and comments will be recorded with your submission.')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Loading evaluation queue');
  await waitFor(() => expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '10 of 40 submitted'));
  expect(screen.getByText('30')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Resume next task' })).toHaveAttribute('href', '/t/tenant/evaluation/draft');
  const table = screen.getByRole('table', { name: 'Assigned evaluation tasks' });
  expect(within(table).getByRole('link', { name: 'Start Response A' })).toHaveAttribute('href', '/t/tenant/evaluation/pending');
  expect(within(table).getByRole('link', { name: 'Resume Response B' })).toHaveAttribute('href', '/t/tenant/evaluation/draft');
  expect(within(table).getByRole('link', { name: 'View Submitted Response C' })).toHaveAttribute('href', '/t/tenant/evaluations/history/submission');
});

it('sends search and status to the server while keeping summary full scope', async () => {
  request.mockImplementation(async (_tenant, path) => (path.includes('summary')
    ? { assigned: 40, submitted: 10, in_progress: 2, remaining: 30, next_task: null }
    : { items: [], next_cursor: null }) as never);
  render(<ServerQueueApp tenantId="tenant" />);
  await screen.findByText('No assigned responses.');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search tasks' }), { target: { value: 'Response B' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'in_progress' } });
  await waitFor(() => expect(request).toHaveBeenCalledWith('tenant', expect.stringContaining('search=Response+B'), expect.anything()));
  await waitFor(() => expect(request).toHaveBeenCalledWith('tenant', expect.stringContaining('status=in_progress'), expect.anything()));
  expect(screen.getByText('No tasks match these filters.')).toBeInTheDocument();
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '10 of 40 submitted');
});

it('shows forbidden access without stale task links', async () => {
  request.mockRejectedValue(new ApiError('forbidden', 403));
  render(<ServerQueueApp tenantId="tenant" />);
  await screen.findByRole('alert');
  expect(screen.getByText('Access denied.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});

it('offers retry after a fetch failure', async () => {
  request.mockRejectedValue(new ApiError('network'));
  render(<ServerQueueApp tenantId="tenant" />);
  await screen.findByText('Connection failed. Try again.');
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
