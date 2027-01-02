// ============================================================
// TG-219, TG-220, TG-221: the notifications screen tells a failed read from an
// empty inbox, keeps «Todo al día» when «No leídas» comes back empty, and never
// lets an older read replace the list.
//
// The real screen and the real notificationService, against the fake backend.
// Each GET of notifications is answered by a handler the test controls, so a
// response can fail (503) or be held and released later.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications/index';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  is_active: true,
} as const;

function notice(id: string, title: string, read: boolean) {
  return {
    id,
    user_id: RIDER.id,
    type: 'announcement',
    title,
    body: 'Detalle',
    data: { type: 'announcement' },
    read,
    created_at: new Date().toISOString(),
  };
}

const READ = notice('n-read', 'Aviso leído', true);
const UNREAD = notice('n-unread', 'Aviso nuevo', false);
const NEWER = notice('n-newer', 'Aviso recién llegado', false);

const EMPTY_TITLE = 'Sin notificaciones';
const CAUGHT_UP = 'Todo al día';
const ERROR_TITLE = 'No pudimos cargar tus notificaciones';

let backend: FakeSupabase;
/** Answers each GET of notifications; the test swaps it. */
let answer: (req: FakeRequest, unread: boolean) => Response | Promise<Response>;

function isInboxRead(r: FakeRequest): boolean {
  return r.method === 'GET' && r.path.startsWith('/rest/v1/notifications');
}

function deferred() {
  let release!: (r: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release };
}

function rowCount(title: string): number {
  return queryAllButtons(`${title}: Detalle`).length;
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  answer = (req) => restRowsResponse(req, []);
  backend.onPath('/rest/v1/notifications', (req) =>
    req.method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'Content-Range': '*/0' } })
      : answer(req, req.path.includes('read=eq.false')),
  );
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('a failed read is not an empty inbox (TG-219)', () => {
  it('shows an error with a retry, never «Sin notificaciones»', async () => {
    answer = () => json({ message: 'upstream unavailable' }, { status: 503 });
    await renderScreen(NotificationsScreen);

    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE));
    expect(screenText()).not.toContain(EMPTY_TITLE);
    expect(queryAllButtons('Reintentar')).toHaveLength(1);
  });

  it('retry reads again with the active filter and shows the notices', async () => {
    answer = (req, unread) => (unread
      ? restRowsResponse(req, [UNREAD])
      : restRowsResponse(req, [UNREAD, READ]));
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));

    answer = () => json({ message: 'upstream unavailable' }, { status: 503 });
    useNotificationStore.getState().setNotifications([]);
    await press(getButton('No leídas'));
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE));

    answer = (req, unread) => restRowsResponse(req, unread ? [UNREAD] : [UNREAD, READ]);
    const before = backend.requests.filter(isInboxRead).length;
    await press(getButton('Reintentar'));
    await waitFor(() => getButton('Aviso nuevo: Detalle'));

    const retries = backend.requests.filter(isInboxRead).slice(before);
    expect(retries.length).toBeGreaterThan(0);
    expect(retries.every((r) => r.path.includes('read=eq.false'))).toBe(true);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(rowCount('Aviso leído')).toBe(0);
  });

  it('a successful read with no rows still shows «Sin notificaciones»', async () => {
    await renderScreen(NotificationsScreen);

    await waitFor(() => expect(screenText()).toContain(EMPTY_TITLE));
    expect(screenText()).not.toContain(ERROR_TITLE);
  });
});

describe('«No leídas» empty after «Todas» had notices (TG-220)', () => {
  it('shows «Todo al día» and «Ver todas», which goes back to «Todas»', async () => {
    answer = (req, unread) => restRowsResponse(req, unread ? [] : [READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));

    await press(getButton('No leídas'));
    await waitFor(() => expect(screenText()).toContain(CAUGHT_UP));
    expect(screenText()).not.toContain(EMPTY_TITLE);

    await press(getButton('Ver todas'));
    await waitFor(() => getButton('Aviso leído: Detalle'));
    const last = backend.requests.filter(isInboxRead).at(-1)!;
    expect(last.path.includes('read=eq.false')).toBe(false);
  });

  it('an inbox with nothing at all still shows «Sin notificaciones» in «No leídas»', async () => {
    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain(EMPTY_TITLE));

    await press(getButton('No leídas'));
    await waitFor(() => expect(screenText()).toContain(EMPTY_TITLE));
    expect(screenText()).not.toContain(CAUGHT_UP);
  });
});

describe('an older read never replaces a newer one (TG-221)', () => {
  it('a late «No leídas» answer does not remove the rows of the later «Todas» read', async () => {
    answer = (req) => restRowsResponse(req, [UNREAD, READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));

    const held = deferred();
    answer = (req, unread) => (unread ? held.promise : restRowsResponse(req, [NEWER, UNREAD, READ]));
    await press(getButton('No leídas'));
    await press(getButton('Todas'));
    await waitFor(() => getButton('Aviso recién llegado: Detalle'));
    expect(rowCount('Aviso leído')).toBe(1);

    held.release(json([UNREAD]));
    await flush();
    await flush();

    expect(rowCount('Aviso recién llegado')).toBe(1);
    expect(rowCount('Aviso leído')).toBe(1);
    expect(rowCount('Aviso nuevo')).toBe(1);
  });

  it('a late answer does not end the later read nor show its result as the list', async () => {
    answer = (req) => restRowsResponse(req, [UNREAD, READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));

    const heldUnread = deferred();
    const heldAll = deferred();
    answer = (_req, unread) => (unread ? heldUnread.promise : heldAll.promise);
    useNotificationStore.getState().setNotifications([]);
    await press(getButton('No leídas'));
    await press(getButton('Todas'));

    // The «No leídas» answer arrives while «Todas» is still on its way: the
    // screen keeps loading and shows neither its rows nor an empty state.
    heldUnread.release(json([]));
    await flush();
    await flush();
    expect(useNotificationStore.getState().isLoading).toBe(true);
    expect(screenText()).not.toContain(EMPTY_TITLE);

    heldAll.release(json([NEWER, UNREAD, READ]));
    await waitFor(() => getButton('Aviso recién llegado: Detalle'));
    expect(useNotificationStore.getState().isLoading).toBe(false);
    expect(rowCount('Aviso leído')).toBe(1);
  });

  it('a late failure does not turn the later read into an error', async () => {
    answer = (req) => restRowsResponse(req, [UNREAD, READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));

    const held = deferred();
    answer = (req, unread) => (unread ? held.promise : restRowsResponse(req, [NEWER, UNREAD, READ]));
    await press(getButton('No leídas'));
    await press(getButton('Todas'));
    await waitFor(() => getButton('Aviso recién llegado: Detalle'));

    held.release(json({ message: 'upstream unavailable' }, { status: 503 }));
    await flush();
    await flush();

    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(rowCount('Aviso recién llegado')).toBe(1);
  });
});
