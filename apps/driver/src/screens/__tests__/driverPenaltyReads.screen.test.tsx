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

async function open(reply: () => Response | Promise<Response>) {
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

function deferred() {
  let finish!: (r: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  return { pending, finish };
}

const spinner = () => document.querySelector('[data-testid="penalties-loading"]');

// TG-255, TG-256, TG-257: the five probes from the plan, kept as regressions.
describe('penalty recovery and late responses (TG-255, TG-256, TG-257)', () => {
  it.each(['focus', 'foreground'] as const)('TG-255: clears the earlier error after a successful %s read', async via => {
    await open(failed);
    expect(getButton(tr('retry'))).toBeTruthy();
    const initial = reads().length;
    backend.onPath(path, () => json(rows));
    await resume(via);
    expect(reads()).toHaveLength(initial + 1);
    expect(screenText()).toContain('-170 CUP');
    expect(screenText()).not.toContain(tr('retry'));
  });

  it.each(['rows', 'error'])('TG-256: preserves the confirmed empty list after late %s', async outcome => {
    await open(() => json(rows));
    const late = deferred();
    backend.onPath(path, () => late.pending);
    const initial = reads().length;
    await resume('focus');
    expect(reads()).toHaveLength(initial + 1);
    backend.onPath(path, () => json([]));
    await resume('foreground');
    expect(screenText()).toContain(empty());
    await act(async () => { late.finish(outcome === 'rows' ? json(rows) : failed()); });
    await flush();
    expect(screenText()).toContain(empty());
    expect(screenText()).not.toContain(total());
    expect(screenText()).not.toContain(tr('retry'));
  });

  it('TG-257: does not announce an empty history while retry is pending', async () => {
    await open(failed);
    const late = deferred();
    backend.onPath(path, () => late.pending);
    await press(getButton(tr('retry')));
    await flush();
    const during = screenText();
    const loadingDuring = spinner();
    await act(async () => { late.finish(json(rows)); });
    await flush();
    expect(screenText()).toContain('-170 CUP');
    expect(during).not.toContain(empty());
    expect(loadingDuring).toBeTruthy();
    expect(spinner()).toBeNull();
  });
});

describe('penalty read boundaries (TG-255, TG-256, TG-257)', () => {
  const userB = { id: '22222222-2222-4222-8222-222222222222', role: 'driver' } as User;
  const forUser = (req: { path: string }, id: string) =>
    new URLSearchParams(req.path.split('?')[1]).get('user_id') === 'eq.' + id;

  it('makes one GET on open and no write requests', async () => {
    await open(() => json(rows));
    expect(reads()).toHaveLength(1);
    expect(backend.requests.filter(r => r.method !== 'GET')).toHaveLength(0);
  });

  it('starts no read before the user is known, then one read for that user', async () => {
    useAuthStore.setState({ user: null });
    await open(() => json(rows));
    expect(reads()).toHaveLength(0);
    expect(screenText()).not.toContain(empty());
    await act(async () => { useAuthStore.getState().setUser(user); });
    await flush();
    expect(reads()).toHaveLength(1);
    expect(screenText()).toContain('-170 CUP');
  });

  it.each(['rows', 'error'])('never shows the previous account %s after switching accounts', async outcome => {
    const lateA = deferred();
    backend.onPath(path, req => (forUser(req, user.id) ? lateA.pending : json([])));
    await renderScreen(PenaltiesScreen);
    await flush();
    await act(async () => { useAuthStore.getState().setUser(userB); });
    await flush();
    expect(reads().filter(r => forUser(r, userB.id))).toHaveLength(1);
    expect(screenText()).toContain(empty());
    await act(async () => { lateA.finish(outcome === 'rows' ? json(rows) : failed()); });
    await flush();
    expect(screenText()).toContain(empty());
    expect(screenText()).not.toContain(total());
    expect(screenText()).not.toContain('-170 CUP');
    expect(screenText()).not.toContain(tr('retry'));
  });

  it('drops the rows on logout and ignores a late answer', async () => {
    await open(() => json(rows));
    const late = deferred();
    backend.onPath(path, () => late.pending);
    await resume('focus');
    await act(async () => { useAuthStore.setState({ user: null }); });
    await flush();
    expect(screenText()).not.toContain('-170 CUP');
    expect(screenText()).not.toContain(total());
    const before = reads().length;
    await act(async () => { late.finish(json(rows)); });
    await flush();
    expect(screenText()).not.toContain('-170 CUP');
    expect(reads()).toHaveLength(before);
  });

  it('ignores an answer that arrives after unmount and reads nothing more', async () => {
    const late = deferred();
    const screen = await open(() => late.pending);
    await screen.unmount();
    await act(async () => { late.finish(json(rows)); });
    await flush();
    await resume('focus');
    await resume('foreground');
    expect(reads()).toHaveLength(1);
  });

  it('keeps a newer failure when an older read succeeds later', async () => {
    await open(() => json(rows));
    const late = deferred();
    backend.onPath(path, () => late.pending);
    await resume('focus');
    backend.onPath(path, failed);
    await resume('foreground');
    expect(getButton(tr('retry'))).toBeTruthy();
    await act(async () => { late.finish(json([])); });
    await flush();
    expect(getButton(tr('retry'))).toBeTruthy();
  });

  it('keeps the spinner when an older read succeeds during a pending retry', async () => {
    await open(failed);
    const old = deferred();
    backend.onPath(path, () => old.pending);
    await resume('focus');
    const current = deferred();
    backend.onPath(path, () => current.pending);
    await press(getButton(tr('retry')));
    await flush();
    await act(async () => { old.finish(json(rows)); });
    await flush();
    expect(spinner()).toBeTruthy();
    expect(screenText()).not.toContain('-170 CUP');
    expect(screenText()).not.toContain(empty());
    await act(async () => { current.finish(json([])); });
    await flush();
    expect(spinner()).toBeNull();
    expect(screenText()).toContain(empty());
  });

  it('keeps Retry after a second failure and clears error and total after an empty answer', async () => {
    await open(failed);
    await press(getButton(tr('retry')));
    await flush();
    expect(getButton(tr('retry'))).toBeTruthy();
    backend.onPath(path, () => json([]));
    await press(getButton(tr('retry')));
    await flush();
    expect(screenText()).toContain(empty());
    expect(screenText()).not.toContain(total());
    expect(screenText()).not.toContain(tr('retry'));
  });
});
