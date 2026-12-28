import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ExperimentApp } from '../components/experiment-app';
import {
  experimentRequest,
  allConfigurationOptions,
} from '../lib/experiment-api';
import { datasetRequest } from '../lib/dataset-api';
import { ApiError } from '../lib/api';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('../lib/experiment-api', () => ({
  experimentRequest: vi.fn(),
  allConfigurationOptions: vi.fn(),
}));
vi.mock('../lib/dataset-api', () => ({ datasetRequest: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});
const request = vi.mocked(experimentRequest);
const options = vi.mocked(allConfigurationOptions);
const datasets = vi.mocked(datasetRequest);
const record = {
  id: 'exp',
  tenant_id: 'tenant',
  name: 'Trial',
  description: null,
  dataset_id: 'dataset',
  dataset_name: 'Questions',
  status: 'draft' as const,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  models: [
    {
      id: 'model',
      provider_configuration_id: 'config',
      configuration_name: 'Primary',
      provider: 'openai',
      model_name: 'gpt-test',
    },
  ],
};

async function completeWizard(modelNames: RegExp[]) {
  await screen.findByRole('heading', { name: 'Details' });
  fireEvent.change(screen.getByLabelText(/Experiment name/), {
    target: { value: 'Trial' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Dataset' });
  fireEvent.click(screen.getByRole('radio', { name: /Questions/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Models' });
  for (const modelName of modelNames)
    fireEvent.click(screen.getByRole('checkbox', { name: modelName }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Review' });
}

it('lists experiments and paginates with backend offsets', async () => {
  request.mockResolvedValue(
    Array.from({ length: 25 }, (_, i) => ({ ...record, id: String(i) })),
  );
  render(<ExperimentApp tenantId="tenant" userId="user" parts={[]} />);
  await screen.findAllByText('Trial');
  expect(screen.getAllByText(/Models: openai gpt-test/)).toHaveLength(25);
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'tenant',
      'experiments',
      '?limit=25&offset=25',
    ),
  );
});

it('shows read-only experiment navigation for viewers', async () => {
  request.mockResolvedValue([record]);
  render(
    <ExperimentApp
      tenantId="tenant"
      userId="user"
      parts={[]}
      canManage={false}
    />,
  );
  await screen.findByText('Trial');
  expect(screen.queryByText('Create Experiment')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Run Experiment' })).toBeNull();
});

it('opens the created run after the existing trigger succeeds', async () => {
  const active = { ...record, status: 'active' as const };
  const created = {
    id: 'run-1',
    experiment_id: 'exp',
    status: 'pending',
    created_at: '2026-01-01T00:00:00Z',
  };
  request.mockImplementation(async (_tenant, _resource, path, body) => {
    if (body !== undefined) return created;
    if (path === '/exp') return active;
    if (path?.includes('/runs/history'))
      return { items: [], total: 0, limit: 25, offset: 0 };
    return [];
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<ExperimentApp tenantId="tenant" userId="user" parts={['exp']} />);
  const trigger = await screen.findByRole('button', { name: 'Run Experiment' });
  await waitFor(() => expect(trigger.hasAttribute('disabled')).toBe(false));
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm run' }));
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith('/t/tenant/experiments/exp/runs/run-1'),
  );
});

it('saves a draft once and navigates to its details', async () => {
  datasets.mockResolvedValue([
    { id: 'dataset', tenant_id: 'tenant', name: 'Questions', status: 'active' },
  ] as never);
  options.mockResolvedValue([
    {
      id: 'first',
      name: 'First',
      provider: 'openai',
      model: 'one',
      is_active: true,
    },
    {
      id: 'second',
      name: 'Second',
      provider: 'google',
      model: 'two',
      is_active: true,
    },
  ]);
  request.mockResolvedValueOnce(record);
  render(<ExperimentApp tenantId="tenant" userId="user" parts={['new']} />);
  await completeWizard([/First/, /Second/]);
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      'tenant',
      'experiments',
      '',
      {
        name: 'Trial',
        description: null,
        dataset_id: 'dataset',
        provider_configuration_ids: ['first', 'second'],
      },
      'POST',
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    ),
  );
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith('/t/tenant/experiments/exp'),
  );
});

it('retains the workflow after a backend availability failure', async () => {
  datasets.mockResolvedValue([
    { id: 'dataset', tenant_id: 'tenant', name: 'Questions', status: 'active' },
  ] as never);
  options.mockResolvedValue([
    {
      id: 'first',
      name: 'First',
      provider: 'openai',
      model: 'one',
      is_active: true,
    },
  ]);
  request.mockRejectedValue(
    new ApiError('validation', 422, 'provider_configuration_ineligible'),
  );
  render(<ExperimentApp tenantId="tenant" userId="user" parts={['new']} />);
  await completeWizard([/First/]);
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringContaining('unavailable'),
  );
  expect(screen.getByRole('button', { name: 'Retry create' })).toBeTruthy();
  expect(options).toHaveBeenCalledTimes(1);
});

it('saves, activates, and triggers one run before opening run details', async () => {
  datasets.mockResolvedValue([
    { id: 'dataset', tenant_id: 'tenant', name: 'Questions', status: 'active' },
  ] as never);
  options.mockResolvedValue([
    {
      id: 'first',
      name: 'First',
      provider: 'openai',
      model: 'one',
      is_active: true,
    },
  ]);
  const run = {
    id: 'run-1',
    experiment_id: 'exp',
    status: 'pending',
    created_at: '2026-01-01T00:00:00Z',
  };
  request.mockImplementation(async (_tenant, _resource, path, body) => {
    if (path === '' && body !== undefined) return record;
    if (path === '/exp' && body !== undefined)
      return { ...record, status: 'active' };
    if (path === '/exp/runs' && body !== undefined) return run;
    return [];
  });
  render(<ExperimentApp tenantId="tenant" userId="user" parts={['new']} />);
  await completeWizard([/First/]);
  await waitFor(() =>
    expect(
      screen
        .getByRole('button', { name: 'Save & Run' })
        .hasAttribute('disabled'),
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save & Run' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm run' }));
  await waitFor(() =>
    expect(push).toHaveBeenCalledWith('/t/tenant/experiments/exp/runs/run-1'),
  );
  const mutations = request.mock.calls.filter((call) => call[3] !== undefined);
  expect(mutations.map((call) => call[2])).toEqual(['', '/exp', '/exp/runs']);
  expect(new Set(mutations.map((call) => call[5]?.idempotencyKey)).size).toBe(
    3,
  );
});

it('keeps choices across Back and blocks invalid progression', async () => {
  datasets.mockResolvedValue([
    { id: 'dataset', tenant_id: 'tenant', name: 'Questions', status: 'active' },
  ] as never);
  options.mockResolvedValue([
    {
      id: 'first',
      name: 'First',
      provider: 'openai',
      model: 'one',
      is_active: true,
    },
  ]);
  render(<ExperimentApp tenantId="tenant" userId="user" parts={['new']} />);
  await screen.findByRole('heading', { name: 'Details' });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('alert').textContent).toContain('experiment name');
  fireEvent.change(screen.getByLabelText(/Experiment name/), {
    target: { value: 'Trial' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Dataset' });
  fireEvent.click(screen.getByRole('radio', { name: /Questions/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Models' });
  fireEvent.click(screen.getByRole('checkbox', { name: /First/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('heading', { name: 'Review' });
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    (screen.getByRole('checkbox', { name: /First/ }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(
    (screen.getByRole('radio', { name: /Questions/ }) as HTMLInputElement)
      .checked,
  ).toBe(true);
});
