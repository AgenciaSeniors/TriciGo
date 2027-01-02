import { act, type ReactNode } from 'react';
import { Alert, AppState, StyleSheet } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import BlockedUsersScreen from '../../../app/profile/blocked-users';

// Props each Pressable received, keyed by the text it shows (TG-336).
const pressed = vi.hoisted(() => new Map<string, Record<string, unknown>>());

// jsdom cannot pull down. Invoke the screen's own RefreshControl callback.
// Pressable is forwarded unchanged; only its props are recorded.
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  const Real = rn.Pressable as unknown as (p: Record<string, unknown>) => ReactNode;
  const label = (p: Record<string, unknown>): string => {
    if (typeof p.accessibilityLabel === 'string') return p.accessibilityLabel;
    const child = p.children as { props?: { children?: unknown } } | undefined;
    return typeof child?.props?.children === 'string' ? child.props.children : '';
  };
  return {
    ...rn,
    Pressable: (p: Record<string, unknown>) => { pressed.set(label(p), p); return <Real {...p} />; },
    RefreshControl: ({ children, onRefresh }: { children: ReactNode; onRefresh: () => void }) => (
      <><button onClick={onRefresh}>Pull</button>{children}</>
    ),
  };
});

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
  pressed.clear();
  backend = installFakeSupabase();
  useAuthStore.getState().setUser(rider);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => { await i18n.changeLanguage('es'); });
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

// TG-336: Unblock and the inline Retry are at least 44 dp tall at the first
// touch. hitSlop is 8 on each side, so the view itself has to be 44 dp, and its
// height may grow when the label wraps at large text sizes.
function touchStyle(text: string) {
  const props = pressed.get(text);
  expect(props, `no Pressable labelled ${text}`).toBeTruthy();
  return StyleSheet.flatten(props!.style as never) as Record<string, unknown> | undefined ?? {};
}

it.each(['es', 'en', 'pt'])('gives Unblock and Retry a 44 dp touch target in %s', async lng => {
  await act(async () => { await i18n.changeLanguage(lng); });
  const unblock = String(i18n.t('block.unblock', { ns: 'common', lng }));
  const retry = String(i18n.t('retry', { ns: 'common', lng }));
  await open(() => json([row]));
  await pull(failure);
  expect(getByText(row.full_name)).toBeTruthy();
  for (const text of [unblock, retry]) {
    const style = touchStyle(text);
    expect(Number(style.minHeight)).toBeGreaterThanOrEqual(44);
    expect(style.justifyContent).toBe('center');
    expect(style.height).toBeUndefined();
    expect(pressed.get(text)!.hitSlop).toBe(8);
  }

  // Unblock still asks first, and cancelling writes nothing.
  await press(getButton(unblock));
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  const buttons = vi.mocked(Alert.alert).mock.calls[0]![2] as { style?: string; onPress?: () => void }[];
  buttons.find(b => b.style === 'cancel')?.onPress?.();
  await flush();
  expect(backend.requests).toHaveLength(2);
  expect(getByText(row.full_name)).toBeTruthy();

  // Retry only reloads the list and drops the inline error once it answers.
  backend.onPath(path, () => json([row]));
  await press(getButton(retry));
  await flush();
  expect(backend.requests).toHaveLength(3);
  expect(getByText(row.full_name)).toBeTruthy();
  expect(queryAllButtons(retry)).toHaveLength(0);
});
