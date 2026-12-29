import { afterEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SubmissionDetail } from '../components/submission-detail';
import { evaluationRequest } from '../lib/evaluation-api';

vi.mock('../lib/evaluation-api', () => ({ evaluationRequest: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children }: React.ComponentProps<'a'>) => <a href={href}>{children}</a> }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('shows only authoritative submitted values in a read-only receipt', async () => {
  vi.mocked(evaluationRequest).mockResolvedValue({
    submission_id: 'receipt-1', assignment_id: 'abcdef12-3456', neutral_label: 'Response 2',
    submitted_at: '2026-12-29T10:00:00Z', rubric: { name: 'Quality', version: 2 },
    scores: [{ criterion_key: 'quality', value: 'pass', rationale: 'Evidence' }],
    criteria: [{ key: 'quality', label: 'Quality', weight: 100 }], feedback: 'Overall note',
    weighted_total: '100.00', prompt: 'Prompt', response_text: 'Response',
    model_name: 'Hidden model', provider_name: 'Hidden provider',
  } as never);
  render(<SubmissionDetail tenantId="tenant" submissionId="receipt-1" />);
  expect(await screen.findByText('100.00%', { exact: false })).toBeInTheDocument();
  expect(screen.getByText('Quality · 100% weight')).toBeInTheDocument();
  expect(screen.getByText('Rationale: Evidence')).toBeInTheDocument();
  expect(screen.getByText('Overall note')).toBeInTheDocument();
  expect(screen.getByText('Evaluation batch abcdef12', { exact: false })).toHaveTextContent('cannot be edited');
  expect(screen.queryByRole('button', { name: /edit|save|submit/i })).not.toBeInTheDocument();
  expect(screen.queryByText('Hidden model')).not.toBeInTheDocument();
  expect(screen.queryByText('Hidden provider')).not.toBeInTheDocument();
  expect(screen.queryByText('Prompt')).not.toBeInTheDocument();
  expect(screen.queryByText('Response', { exact: true })).not.toBeInTheDocument();
});
