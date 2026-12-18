import { act } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications/index';

const rider: User = {
  id: '11111111-1111-4111-8111-111111111111', role: 'customer', full_name: 'Pasajera de prueba',
  phone: null, is_active: true, level: 'bronce', email: null, avatar_url: null,
  preferred_language: 'es', total_rides: 0, total_spent: 0, cancellation_count: 0,
  last_cancellation_at: null, sms_notifications_enabled: false,
  created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
};
const label = (key: string) => tr(`notifications.${key}`, { ns: 'rider' });
const path = '/rest/v1/notifications';
function notice(n: number, read: boolean) {
  return {
    id: `notice-${n}`, user_id: rider.id, type: 'announcement', read,
    title: `Aviso ${n}`, body: `Mensaje de prueba ${n}`, data: {},
    created_at: new Date(Date.UTC(2026, 11, 10, 15, n)).toISOString(),
  };
}
const seen = notice(1, true);
const pending = notice(2, false);
const fresh = notice(3, false);
const row = (item: ReturnType<typeof notice>) => `${item.title}: ${item.body}`;
let backend: FakeSupabase;
let items: ReturnType<typeof notice>[];
let unavailable: boolean;

beforeEach(() => {
  useAuthStore.getState().setUser(rider);
  useNotificationStore.getState().reset();
  items = [pending, seen];
  unavailable = false;
  backend = installFakeSupabase();
  backend.onPath(path, req => {
    if (unavailable) return json({ message: 'Sin conexión' }, { status: 503 });
    const query = new URLSearchParams(req.path.split('?')[1]);
    return json(query.get('read') === 'eq.false' ? items.filter(item => !item.read) : items);
  });
});

async function openInbox() {
  await renderScreen(NotificationsScreen);
  await flush();
}

function expectReads(start: number, filter: 'all' | 'unread') {
  const requests = backend.requests.slice(start);
  expect(requests.length).toBeGreaterThan(0);
  for (const req of requests) {
    expect(req.method).toBe('GET');
    expect(req.path.split('?')[0]).toBe(path);
    const query = new URLSearchParams(req.path.split('?')[1]);
    expect(query.get('user_id')).toBe(`eq.${rider.id}`);
    expect(query.get('read')).toBe(filter === 'unread' ? 'eq.false' : null);
    expect(query.get('order')).toBe('created_at.desc');
    expect(query.get('limit')).toBe('20');
    expect(Number(query.get('offset'))).toBe(0);
  }
}

async function select(filter: 'all' | 'unread') {
  const start = backend.requests.length;
  await press(getByText(label(filter)));
  expectReads(start, filter);
}

async function refocus() {
  await act(async () => { refocusScreens(); });
  await flush();
}

it('shows the empty inbox after a successful read with no notices', async () => {
  items = [];
  await openInbox();
  expectReads(0, 'all');
  expect(getByText(label('empty'))).toBeTruthy();
  expect(queryAllByText(label('mark_all_read'))).toHaveLength(0);
});

it('requests only unread notices and restores read rows on switching back', async () => {
  await openInbox();
  expectReads(0, 'all');
  expect(getButton(row(seen))).toBeTruthy();
  expect(getByText(label('mark_all_read'))).toBeTruthy();

  await select('unread');
  expect(getButton(row(pending))).toBeTruthy();
  expect(queryAllButtons(row(seen))).toHaveLength(0);

  await select('all');
  expect(getButton(row(seen))).toBeTruthy();
  expect(queryAllButtons(row(pending))).toHaveLength(1);
});

it('hides the bulk read action when the whole list has already been read', async () => {
  items = [seen];
  await openInbox();
  expect(getButton(row(seen))).toBeTruthy();
  expect(queryAllByText(label('mark_all_read'))).toHaveLength(0);
});

it.each(['all', 'unread'] as const)('refreshes %s on focus and replaces the old snapshot', async filter => {
  await openInbox();
  if (filter === 'unread') await select(filter);
  expect(getButton(row(pending))).toBeTruthy();

  items = [fresh, seen];
  const start = backend.requests.length;
  await refocus();
  expectReads(start, filter);
  expect(getButton(row(fresh))).toBeTruthy();
  expect(queryAllButtons(row(pending))).toHaveLength(0);
  expect(queryAllButtons(row(seen))).toHaveLength(filter === 'all' ? 1 : 0);
});

it('recovers on focus after an unavailable first read', async () => {
  unavailable = true;
  await openInbox();
  expectReads(0, 'all');
  const start = backend.requests.length;
  unavailable = false;
  await refocus();
  await waitFor(() => getButton(row(pending)));
  expectReads(start, 'all');
  expect(queryAllByText(label('empty'))).toHaveLength(0);
});

it('keeps the last successful list during a failed refresh and accepts the next one', async () => {
  await openInbox();
  unavailable = true;
  await refocus();
  expect(getButton(row(pending))).toBeTruthy();
  unavailable = false;
  items = [fresh];
  await refocus();
  expect(getButton(row(fresh))).toBeTruthy();
  expect(queryAllButtons(row(pending))).toHaveLength(0);
});
