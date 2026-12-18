import { act, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import BlockedUsersScreen from '../../../app/profile/blocked-users';

// jsdom cannot pull down. Invoke the screen's own RefreshControl callback.
vi.mock('react-native', async original => ({
  ...await original<typeof import('react-native')>(),
  RefreshControl: ({ children, onRefresh }: { children: ReactNode; onRefresh: () => void }) => (
    <><button onClick={onRefresh}>Pull</button>{children}</>
  ),
}));

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const path = '/rest/v1/rpc/get_blocked_users';
const row = {
  blocked_id: 'blocked-row', full_name: 'Perfil de prueba', avatar_url: null,
  reason: null, created_at: '2026-12-01T12:00:00Z',
};
const failure = () => json({ message: 'Synthetic failure' }, { status: 503 });
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  useAuthStore.getState().setUser(rider);
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(backend.requests.length).toBeGreaterThan(0);
  for (const req of backend.requests) expect([req.method, req.path]).toEqual(['POST', path]);
});

async function open(first: () => Response | Promise<Response>) {
  backend.onPath(path, first);
  await renderScreen(BlockedUsersScreen);
  await flush();
  expect(backend.requests).toHaveLength(1);
}

async function pull(next: () => Response) {
  backend.onPath(path, next);
  await press(getButton('Pull'));
  await flush();
  expect(backend.requests).toHaveLength(2);
}

it('clears old rows when a manual refresh confirms an empty list', async () => {
  await open(() => json([row]));
  expect(getByText(row.full_name)).toBeTruthy();
  await pull(() => json([]));
  expect(screenText()).toContain(tr('block.no_blocked'));
  expect(screenText()).not.toContain(row.full_name);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});

it('replaces a confirmed empty state with the new row on manual refresh', async () => {
  await open(() => json([]));
  expect(screenText()).toContain(tr('block.no_blocked'));
  await pull(() => json([{ ...row, full_name: null, reason: 'Motivo de prueba' }]));
  expect(screenText()).toContain(tr('block.this_user'));
  expect(screenText()).toContain('Motivo de prueba');
  expect(screenText()).not.toContain(tr('block.no_blocked'));
});

it('offers retry after a failed refresh and a failed retry until the list recovers', async () => {
  await open(() => json([row]));
  expect(getByText(row.full_name)).toBeTruthy();
  await pull(failure);
  for (const count of [2, 3]) {
    expect(backend.requests).toHaveLength(count);
    expect(screenText()).toContain(tr('errors.generic'));
    expect(screenText()).not.toContain('Synthetic failure');
    expect(screenText()).not.toContain(tr('block.no_blocked'));
    if (count === 3) backend.onPath(path, () => json([]));
    await press(getButton(tr('retry')));
    await flush();
  }
  expect(backend.requests).toHaveLength(4);
  expect(screenText()).toContain(tr('block.no_blocked'));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});

it('keeps the empty state hidden while the initial response is pending', async () => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  await open(() => pending);
  expect(screenText()).not.toContain(tr('block.no_blocked'));
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  await act(async () => { resolve(json([])); });
  await waitFor(() => getByText(tr('block.no_blocked')));
});

// TG-243: the list follows the rider back to the screen and back to the app.
it.each(['focus', 'foreground'])('reloads after returning via %s', async mode => {
  const events = vi.spyOn(AppState, 'addEventListener');
  await open(() => json([row]));
  expect(getByText(row.full_name)).toBeTruthy();
  backend.onPath(path, () => json([]));
  await act(async () => {
    if (mode === 'focus') refocusScreens();
    else for (const [event, fn] of events.mock.calls) if (event === 'change') fn('active');
  });
  await flush();
  expect(backend.requests).toHaveLength(2);
  expect(screenText()).toContain(tr('block.no_blocked'));
  expect(screenText()).not.toContain(row.full_name);
});

// TG-244: only the newest read may change what the rider sees.
it.each(['row', '503'])('ignores a delayed initial %s after a newer pull', async result => {
  let resolve!: (response: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  await open(() => pending);
  await pull(() => json([]));
  expect(screenText()).toContain(tr('block.no_blocked'));
  await act(async () => { resolve(result === 'row' ? json([row]) : failure()); });
  await flush();
  expect(screenText()).toContain(tr('block.no_blocked'));
  expect(screenText()).not.toContain(row.full_name);
  expect(queryAllButtons(tr('retry'))).toHaveLength(0);
});

// A failed refresh never erases what the server already confirmed.
it.each(['row', 'empty'])('keeps the confirmed %s after a failed refresh', async kind => {
  await open(() => json(kind === 'row' ? [row] : []));
  await pull(failure);
  expect(screenText()).toContain(tr('errors.generic'));
  if (kind === 'row') expect(getByText(row.full_name)).toBeTruthy();
  else expect(screenText()).toContain(tr('block.no_blocked'));
});
