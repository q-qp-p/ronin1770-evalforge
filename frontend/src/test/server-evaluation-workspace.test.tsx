import { afterEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ServerEvaluationWorkspace } from '../components/server-evaluation-workspace';
import { evaluationAllPages, evaluationRequest } from '../lib/evaluation-api';
import { ApiError } from '../lib/api';

const push = vi.fn();
const router = { push };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

vi.mock('../lib/evaluation-api', () => ({
  evaluationRequest: vi.fn(),
  evaluationAllPages: vi.fn(),
  jsonRequest: (method: string, body: unknown, key?: string) => ({
    method,
    body: JSON.stringify(body),
    headers: key ? { 'Idempotency-Key': key } : {},
  }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.ComponentProps<'a'>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const request = vi.mocked(evaluationRequest);
const pages = vi.mocked(evaluationAllPages);
const detail = {
  task_id: 'task-2',
  assignment_id: 'batch',
  batch_label: 'Evaluation batch',
  neutral_label: 'Response B',
  rubric: { name: 'Quality', version: 1 },
  position: 2,
  total: 3,
  status: 'pending',
  prompt: 'Question',
  context: 'More context',
  response_text: '<script>alert(1)</script>',
  revision: 1,
  criteria: [
    {
      key: 'quality',
      label: 'Quality',
      kind: 'pass_fail',
      weight: 100,
      required: true,
      require_rationale: true,
    },
  ],
};
const tasks = [1, 2, 3].map((number) => ({
  task_id: `task-${number}`,
  assignment_id: 'batch',
  batch_label: 'Evaluation batch',
  submission_id: null,
  neutral_label: `Response ${number}`,
  status: 'pending',
  rubric: { id: 'rubric', name: 'Quality', version: 1 },
  updated_at: '',
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  push.mockClear();
});

it('shows authorized task position, navigation and escaped response text', async () => {
  request.mockResolvedValue(detail as never);
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await screen.findByText('Task 2 of 3', { exact: false });
  expect(screen.getByText('Blind Review: Model and provider identities are hidden during evaluation to reduce potential bias. Evaluate the response using the published rubric and the evidence presented. Your scores and comments will be recorded with your submission.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Previous task' })).toHaveAttribute(
    'href',
    '/t/tenant/evaluation/task-1',
  );
  expect(screen.getByRole('link', { name: 'Next task' })).toHaveAttribute(
    'href',
    '/t/tenant/evaluation/task-3',
  );
  expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
  expect(document.querySelector('script')).toBeNull();
  expect(
    screen.getByRole('tabpanel', { name: 'Response' }),
  ).toBeInTheDocument();
  expect(screen.getByRole('tabpanel', { name: 'Rubric' })).toBeInTheDocument();
});

it('preserves score and rationale while switching tabs and blocks unsaved link navigation', async () => {
  request.mockResolvedValue(detail as never);
  pages.mockResolvedValue(tasks as never);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await screen.findByRole('combobox', { name: 'Quality' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Quality' }), {
    target: { value: 'pass' },
  });
  fireEvent.change(screen.getByRole('textbox', { name: 'Quality rationale' }), {
    target: { value: 'Evidence' },
  });
  fireEvent.click(screen.getByRole('tab', { name: 'Response' }));
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Response' }), {
    key: 'ArrowRight',
  });
  expect(screen.getByRole('tab', { name: 'Rubric' })).toHaveFocus();
  fireEvent.click(screen.getByRole('tab', { name: 'Rubric' }));
  expect(screen.getByRole('combobox', { name: 'Quality' })).toHaveValue('pass');
  expect(
    screen.getByRole('textbox', { name: 'Quality rationale' }),
  ).toHaveValue('Evidence');
  const link = await screen.findByRole('link', { name: 'Next task' });
  fireEvent.click(link);
  expect(confirm).toHaveBeenCalled();
  expect(
    screen.getByText('Unsaved changes', { exact: false }),
  ).toBeInTheDocument();
});

it('uses the current draft revision when saving and clears the unsaved indicator', async () => {
  request.mockImplementation(async (_tenant, path) =>
    path.endsWith('/draft')
      ? ({ revision: 2 } as never)
      : ({
          ...detail,
          draft: { criteria: [], feedback: '', revision: 1 },
        } as never),
  );
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await screen.findByRole('combobox', { name: 'Quality' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Quality' }), {
    target: { value: 'pass' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() =>
    expect(
      screen.getByText('Draft saved', { exact: false }),
    ).toBeInTheDocument(),
  );
  const call = request.mock.calls.find(([, path]) => path.endsWith('/draft'));
  expect(JSON.parse(String(call?.[2]?.body))).toMatchObject({
    expected_draft_revision: 1,
    criteria: [{ criterion_key: 'quality', value: 'pass' }],
  });
});

async function openReview() {
  await screen.findByRole('combobox', { name: 'Quality' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Quality' }), { target: { value: 'pass' } });
  expect(screen.getByRole('button', { name: 'Review submission' })).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: 'Quality rationale' }), { target: { value: 'Evidence' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review submission' }));
  await screen.findByRole('heading', { name: 'Review submission' });
}

it('reviews values and comments before explicit final confirmation, then opens the receipt', async () => {
  request.mockImplementation(async (_tenant, path) => path.endsWith('/submissions')
    ? ({ submission_id: 'receipt-1' } as never) : (detail as never));
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await openReview();
  expect(screen.getByText('Evidence')).toBeInTheDocument();
  expect(screen.getByText('No feedback')).toBeInTheDocument();
  expect(screen.getByText('Quality version 1', { exact: false })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm submission' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('cannot be edited or withdrawn');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Submit final evaluation' }));
  await waitFor(() => expect(push).toHaveBeenCalledWith('/t/tenant/evaluations/history/receipt-1'));
  const call = request.mock.calls.find(([, path]) => path.endsWith('/submissions'));
  expect(JSON.parse(String(call?.[2]?.body))).toMatchObject({ expected_draft_revision: 0, expected_task_revision: 1, criteria: [{ criterion_key: 'quality', value: 'pass', rationale: 'Evidence' }] });
});

it('prevents duplicate clicks while a submission is pending', async () => {
  let resolveSubmission!: (value: unknown) => void;
  request.mockImplementation(async (_tenant, path) => path.endsWith('/submissions')
    ? await new Promise((resolve) => { resolveSubmission = resolve; }) as never : detail as never);
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await openReview();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm submission' }));
  const finalButton = screen.getByRole('button', { name: 'Submit final evaluation' });
  fireEvent.click(finalButton);
  fireEvent.click(finalButton);
  expect(request.mock.calls.filter(([, path]) => path.endsWith('/submissions'))).toHaveLength(1);
  resolveSubmission({ submission_id: 'receipt-1' });
  await waitFor(() => expect(push).toHaveBeenCalled());
});

it('reconciles a lost response and retries only the identical request', async () => {
  let submissions = 0;
  request.mockImplementation(async (_tenant, path) => {
    if (path.endsWith('/submissions')) {
      submissions++;
      if (submissions === 1) throw new ApiError('network');
      return { submission_id: 'receipt-1' } as never;
    }
    return detail as never;
  });
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await openReview();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm submission' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit final evaluation' }));
  const retry = await screen.findByRole('button', { name: 'Retry identical submission' });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  await waitFor(() => expect(push).toHaveBeenCalledWith('/t/tenant/evaluations/history/receipt-1'));
  const calls = request.mock.calls.filter(([, path]) => path.endsWith('/submissions'));
  expect(calls).toHaveLength(2);
  expect(calls[0][2]?.body).toEqual(calls[1][2]?.body);
  expect(calls[0][2]?.headers).toEqual(calls[1][2]?.headers);
});

it('opens the authoritative receipt when reconciliation finds a committed submission', async () => {
  let reads = 0;
  request.mockImplementation(async (_tenant, path) => {
    if (path.endsWith('/submissions')) throw new ApiError('network');
    reads++;
    return reads === 1 ? detail as never : { ...detail, status: 'submitted', submission: { id: 'receipt-1' } } as never;
  });
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await openReview();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm submission' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit final evaluation' }));
  await waitFor(() => expect(push).toHaveBeenCalledWith('/t/tenant/evaluations/history/receipt-1'));
  expect(request.mock.calls.filter(([, path]) => path.endsWith('/submissions'))).toHaveLength(1);
});

it('blocks a stale revision and keeps the user on the scoring form', async () => {
  request.mockImplementation(async (_tenant, path) => {
    if (path.endsWith('/submissions')) throw new ApiError('conflict', 412, 'stale_revision');
    return detail as never;
  });
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await openReview();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm submission' }));
  fireEvent.click(screen.getByRole('button', { name: 'Submit final evaluation' }));
  expect(await screen.findByRole('button', { name: 'Reload server version' })).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Revision conflict' })).toBeInTheDocument();
  expect(push).not.toHaveBeenCalled();
});

it('preserves newer edits during an in-flight save and announces the server revision', async () => {
  let completeSave!: (value: unknown) => void;
  request.mockImplementation(async (_tenant, path) => path.endsWith('/draft')
    ? await new Promise((resolve) => { completeSave = resolve; }) as never
    : detail as never);
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await screen.findByRole('combobox', { name: 'Quality' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Feedback' }), { target: { value: 'First edit' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Feedback' }), { target: { value: 'Later edit' } });
  completeSave({ revision: 1, updated_at: '2026-01-01T00:00:00Z' });
  await waitFor(() => expect(screen.getByText('Newer edits remain unsaved.', { exact: false })).toBeInTheDocument());
  expect(screen.getByRole('textbox', { name: 'Feedback' })).toHaveValue('Later edit');
  expect(screen.getByText('Unsaved changes', { exact: false })).toBeInTheDocument();
});

it('retains a selectable copy of edits after a draft revision conflict', async () => {
  request.mockImplementation(async (_tenant, path) => {
    if (path.endsWith('/draft')) throw new ApiError('conflict', 412, 'stale_revision');
    return detail as never;
  });
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await screen.findByRole('textbox', { name: 'Feedback' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Feedback' }), { target: { value: 'Local evidence' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  const copy = await screen.findByRole('textbox', { name: 'Unsaved changes to copy' });
  expect(copy).toHaveValue(expect.stringContaining('Local evidence'));
  expect(copy).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByRole('textbox', { name: 'Feedback' })).toHaveValue('Local evidence');
});
