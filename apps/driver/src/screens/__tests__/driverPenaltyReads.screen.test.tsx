import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import PenaltiesScreen from '../../../app/profile/penalties';

const user = { id: '11111111-1111-4111-8111-111111111111', role: 'driver' } as User;
const path = '/rest/v1/cancellation_penalties';
const rows = [
  { id: 'a', reason: 'primera_prueba', amount: 125, created_at: '2026-12-10T16:00:00Z' },
  { id: 'b', reason: null, amount: 45, created_at: '2026-12-01T16:00:00Z' },
];
const empty = () => tr('penalties.no_penalties', { ns: 'driver' });
const total = () => tr('penalties.total', { ns: 'driver' });
const failed = () => json({ message: 'Service unavailable' }, { status: 503 });
const listeners = new Set<(state: AppStateStatus) => void>();
let backend: FakeSupabase;

beforeEach(async () => {
  vi.spyOn(AppState, 'addEventListener').mockImplementation((event, fn) => {
    if (event === 'change') listeners.add(fn);
    return { remove: () => { listeners.delete(fn); } };
  });
  backend = installFakeSupabase();
  await backend.signIn(user);
  useAuthStore.getState().setUser(user);
});

afterEach(() => {
  listeners.clear();
  vi.restoreAllMocks();
});

const reads = () => backend.requests.filter(req => req.path.startsWith(path));

async function open(reply: () => Response) {
  backend.onPath(path, reply);
  const screen = await renderScreen(PenaltiesScreen);
  await flush();
  return screen;
}

async function resume(via: 'focus' | 'foreground') {
  await act(async () => {
    if (via === 'focus') refocusScreens();
    else {
      for (const listener of listeners) listener('background');
      for (const listener of listeners) listener('active');
    }
  });
  await flush();
}

describe('driver penalty history (TG-12)', () => {
  it('reads the current user in newest-first order and totals the returned amounts', async () => {
    await open(() => json(rows));
    expect(reads().length).toBeGreaterThan(0);
    for (const req of reads()) {
      expect(req.method).toBe('GET');
      const params = new URLSearchParams(req.path.split('?')[1]);
      expect(params.get('user_id')).toBe('eq.' + user.id);
      expect(params.get('order')).toBe('created_at.desc');
      expect(params.get('limit')).toBe('50');
    }
    expect(screenText()).toContain('primera prueba');
    expect(screenText()).toContain(tr('penalties.cancellation', { ns: 'driver' }));
    expect(screenText()).toContain('-125 CUP');
    expect(screenText()).toContain('-45 CUP');
    expect(screenText()).toContain('-170 CUP');
    expect(screenText()).not.toContain(empty());
  });

  it.each(['focus', 'foreground'] as const)('replaces the summary after a confirmed empty read on %s', async via => {
    const screen = await open(() => json(rows));
    expect(screenText()).toContain(total());
    const initial = reads().length;
    backend.onPath(path, () => json([]));
    await resume(via);
    expect(reads()).toHaveLength(initial + 1);
    expect(screenText()).toContain(empty());
    expect(screenText()).not.toContain(total());
    expect(screenText()).not.toContain('primera prueba');
    await screen.unmount();
    await resume(via);
    expect(reads()).toHaveLength(initial + 1);
  });

  it('offers retry for a failed read and shows the rows after it succeeds', async () => {
    await open(failed);
    expect(screenText()).not.toContain(empty());
    const initial = reads().length;
    backend.onPath(path, () => json(rows));
    await press(getButton(tr('retry')));
    await flush();
    expect(reads()).toHaveLength(initial + 1);
    expect(screenText()).toContain('-170 CUP');
    expect(screenText()).not.toContain(tr('retry'));
  });
});
