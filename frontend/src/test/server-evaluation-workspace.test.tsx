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
});

it('shows authorized task position, navigation and escaped response text', async () => {
  request.mockResolvedValue(detail as never);
  pages.mockResolvedValue(tasks as never);
  render(<ServerEvaluationWorkspace tenantId="tenant" taskId="task-2" />);
  await screen.findByText('Task 2 of 3', { exact: false });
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
