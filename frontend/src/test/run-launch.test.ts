import { afterEach, expect, it } from 'vitest';
import {
  beginLaunch,
  clearLaunch,
  launchStorageKey,
  readLaunch,
} from '../lib/run-launch';

afterEach(() => localStorage.clear());

it('persists a launch before submission and reuses its key', () => {
  const key = launchStorageKey('tenant', 'user', 'experiment');
  const first = beginLaunch(key, 'experiment');
  expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(beginLaunch(key, 'experiment')).toEqual(first);
  expect(readLaunch(key)).toEqual(first);
});

it('clearing one tab operation preserves another tab operation', () => {
  const key = launchStorageKey('tenant', 'user', 'experiment');
  const first = { id: 'a', experimentId: 'experiment' };
  const second = { id: 'b', experimentId: 'experiment' };
  localStorage.setItem(`${key}:a`, JSON.stringify(first));
  localStorage.setItem(`${key}:b`, JSON.stringify(second));
  clearLaunch(key, first.id);
  expect(readLaunch(key)).toEqual(second);
});
