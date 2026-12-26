// ============================================================
// TG-219 / TG-221 follow-up: the notifications list with rows on screen.
//
// R1: a failed refresh with rows already shown used to leave the screen stuck: the rows stayed, no
// notice appeared and the next scroll sent no page request (loadError blocked pagination).
// R2: a page request that a refresh superseded kept the pagination lock until it finished, so the
// next scroll after the refresh sent nothing.
//
// The real screen and notificationService against the fake backend. The FlatList is replaced by a
// plain list that exposes onEndReached and the RefreshControl's onRefresh: jsdom has no layout, so
// react-native-web never scrolls on its own.
// ============================================================

import { act, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import Toast from 'react-native-toast-message';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

type ListProps = {
  data: unknown[];
  keyExtractor: (item: unknown) => string;
  renderItem: (info: { item: unknown; index: number }) => ReactNode;
  ListHeaderComponent?: ReactNode;
  onEndReached?: () => void;
  refreshControl?: ReactElement<{ onRefresh?: () => void }>;
};
const list = vi.hoisted(() => ({
  onEndReached: undefined as undefined | (() => void),
  onRefresh: undefined as undefined | (() => void),
}));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlatList: ({ data, keyExtractor, renderItem, ListHeaderComponent, onEndReached, refreshControl }: ListProps) => {
    list.onEndReached = onEndReached;
    list.onRefresh = isValidElement(refreshControl) ? refreshControl.props.onRefresh : undefined;
    return createElement('div', null, ListHeaderComponent,
      data.map((item, index) => createElement('div', { key: keyExtractor(item) }, renderItem({ item, index }))));
  },
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  is_active: true,
} as const;

function page(from: number, count = 20) {
  return Array.from({ length: count }, (_, i) => ({
    id: `n-${from + i}`,
    user_id: RIDER.id,
    type: 'announcement',
    title: `Aviso ${from + i}`,
    body: 'Detalle',
    data: { type: 'announcement' },
    read: true,
    created_at: new Date(Date.UTC(2026, 11, 1) - (from + i) * 60_000).toISOString(),
  }));
}

const ERROR_TITLE = 'No pudimos cargar tus notificaciones';

let backend: FakeSupabase;
let answer: (req: FakeRequest) => Response | Promise<Response>;

function inboxReads(): FakeRequest[] {
  return backend.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/rest/v1/notifications'));
}
/** Where the page asked for starts: 0 for the first one, or after the notice it names (n-19 → 20). */
function startOf(r: FakeRequest): number {
  const m = /id\.lt\."?n-(\d+)/.exec(decodeURIComponent(r.path));
  return m ? Number(m[1]) + 1 : 0;
}
function rowCount(): number {
  return queryAllButtons(/^Aviso \d+: Detalle$/).length;
}
function deferred() {
  let release!: (r: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release };
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  answer = (req) => restRowsResponse(req, page(startOf(req)));
  backend.onPath('/rest/v1/notifications', (req) =>
    req.method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'Content-Range': '*/0' } })
      : answer(req),
  );
  list.onEndReached = undefined;
  list.onRefresh = undefined;
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openWithFirstPage() {
  await renderScreen(NotificationsScreen);
  await waitFor(() => getButton('Aviso 0: Detalle'));
  expect(rowCount()).toBe(20);
}

describe('a failed refresh with rows on screen (R1)', () => {
  it('keeps the rows, says the refresh failed and lets the next scroll load a page', async () => {
    await openWithFirstPage();

    answer = () => json({ message: 'upstream unavailable' }, { status: 503 });
    await act(async () => { list.onRefresh?.(); });
    await flush();
    await flush();

    expect(rowCount()).toBe(20);
    expect(screenText()).toContain(ERROR_TITLE);
    expect(queryAllButtons('Reintentar')).toHaveLength(1);

    // The connection is back: scrolling asks for the next page.
    answer = (req) => restRowsResponse(req, page(startOf(req)));
    const before = inboxReads().length;
    await act(async () => { list.onEndReached?.(); });
    await waitFor(() => getButton('Aviso 20: Detalle'));
    const sent = inboxReads().slice(before);
    expect(sent).toHaveLength(1);
    expect(startOf(sent[0]!)).toBe(20);
    expect(rowCount()).toBe(40);
    // A page that loaded clears the notice.
    expect(screenText()).not.toContain(ERROR_TITLE);
  });

  it('«Reintentar» reads the first page again and clears the notice', async () => {
    await openWithFirstPage();

    answer = () => json({ message: 'upstream unavailable' }, { status: 503 });
    await act(async () => { list.onRefresh?.(); });
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE));

    answer = (req) => restRowsResponse(req, page(startOf(req)));
    const before = inboxReads().length;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).not.toContain(ERROR_TITLE));
    const sent = inboxReads().slice(before);
    expect(sent).toHaveLength(1);
    expect(startOf(sent[0]!)).toBe(0);
    expect(rowCount()).toBe(20);
  });
});

describe('a page request superseded by a refresh (R2)', () => {
  it('releases the pagination lock, and the stale page never frees a newer one', async () => {
    await openWithFirstPage();

    // A page is on its way and does not answer yet.
    const stale = deferred();
    answer = (req) => (startOf(req) > 0 ? stale.promise : restRowsResponse(req, page(0)));
    await act(async () => { list.onEndReached?.(); });
    await flush();
    expect(inboxReads().filter((r) => startOf(r) === 20)).toHaveLength(1);

    // A refresh replaces it and answers 20 rows.
    await act(async () => { list.onRefresh?.(); });
    await flush();
    await flush();
    expect(rowCount()).toBe(20);

    // The next scroll sends a new page request even though the old one is still pending.
    const fresh = deferred();
    answer = (req) => (startOf(req) > 0 ? fresh.promise : restRowsResponse(req, page(0)));
    const before = inboxReads().length;
    await act(async () => { list.onEndReached?.(); });
    await flush();
    expect(inboxReads().length).toBe(before + 1);

    // The old page answering late must not free the lock of the new page in flight.
    stale.release(json(page(20)));
    await flush();
    await flush();
    await act(async () => { list.onEndReached?.(); });
    await flush();
    expect(inboxReads().length).toBe(before + 1);
    expect(rowCount()).toBe(20);

    fresh.release(json(page(20)));
    await waitFor(() => getButton('Aviso 20: Detalle'));
    expect(rowCount()).toBe(40);
  });
});

// TG-264: cover the order in which the end callback happens first. The
// converse, before React commits the reload, is reproduced in the QA plan.
describe('a reload after rapid end-of-list events', () => {
  it.each(['page', 'error'])('keeps the short new list after a late %s', async result => {
    await openWithFirstPage();
    const oldPage = deferred();
    const start = inboxReads().length;
    answer = req => startOf(req) ? oldPage.promise : restRowsResponse(req, page(100, 2));
    await act(async () => {
      list.onEndReached?.();
      list.onEndReached?.();
      list.onRefresh?.();
    });
    await flush();
    expect(inboxReads().slice(start).map(startOf).sort((a, b) => a - b)).toEqual([0, 20]);
    expect(getButton('Aviso 100: Detalle')).toBeTruthy();
    await act(async () => {
      oldPage.release(result === 'page' ? json(page(20)) : json({}, { status: 503 }));
    });
    await flush();
    expect(rowCount()).toBe(2);
    expect(getButton('Aviso 101: Detalle')).toBeTruthy();
    expect(Toast.show).not.toHaveBeenCalled();
    expect(screenText()).not.toContain(ERROR_TITLE);
    await act(async () => { list.onEndReached?.(); });
    await flush();
    expect(inboxReads()).toHaveLength(start + 2);
  });

  it('recovers on focus after a failed pull and ignores a pending old page', async () => {
    await openWithFirstPage();
    const oldPage = deferred();
    answer = req => startOf(req) ? oldPage.promise : json({}, { status: 503 });
    await act(async () => { list.onEndReached?.(); });
    await flush();
    await act(async () => { list.onRefresh?.(); });
    await flush();
    expect(screenText()).toContain(ERROR_TITLE);
    expect(rowCount()).toBe(20);
    answer = req => restRowsResponse(req, page(200, 1));
    await act(async () => { refocusScreens(); });
    await flush();
    expect(getButton('Aviso 200: Detalle')).toBeTruthy();
    await act(async () => { oldPage.release(json(page(20))); });
    await flush();
    expect(rowCount()).toBe(1);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
  });
});

// TG-264: a reload owns the list from the moment it starts. An end-of-list
// callback from the render before the reload still sees the old loading flag;
// it must not read a page over the reload or take its request number.
describe('a reload owns the list until it answers (TG-264)', () => {
  it.each(['pull', 'focus'])('X219 a %s reload wins over rapid end events within the same turn', async mode => {
    await openWithFirstPage();
    const slow = deferred();
    const start = inboxReads().length;
    answer = req => startOf(req) ? restRowsResponse(req, page(20)) : slow.promise;
    await act(async () => {
      if (mode === 'pull') list.onRefresh?.();
      else refocusScreens();
      list.onEndReached?.();
      list.onEndReached?.();
    });
    await flush();
    const starts = inboxReads().slice(start).map(startOf);
    await act(async () => { slow.release(json(page(100, 2))); });
    await flush();
    expect({ starts, rows: rowCount() }).toEqual({ starts: [0], rows: 2 });
    expect(getButton('Aviso 100: Detalle')).toBeTruthy();
  });

  it.each(['pull', 'focus'])('a %s reload after a page read in flight keeps its own rows', async mode => {
    await openWithFirstPage();
    const oldPage = deferred();
    const reload = deferred();
    const start = inboxReads().length;
    answer = req => startOf(req) ? oldPage.promise : reload.promise;
    await act(async () => { list.onEndReached?.(); });
    await flush();
    await act(async () => {
      if (mode === 'pull') list.onRefresh?.();
      else refocusScreens();
    });
    await flush();
    expect(inboxReads().slice(start).map(startOf)).toEqual([20, 0]);
    await act(async () => { reload.release(json(page(100, 2))); });
    await flush();
    expect(rowCount()).toBe(2);
    // The old page answering late does not append to the reload's rows.
    await act(async () => { oldPage.release(json(page(20))); });
    await flush();
    expect(rowCount()).toBe(2);
    expect(getButton('Aviso 101: Detalle')).toBeTruthy();
    expect(Toast.show).not.toHaveBeenCalled();
  });

  it.each(['pull', 'focus'])('a %s reload that fails releases the list for the next scroll', async mode => {
    await openWithFirstPage();
    const start = inboxReads().length;
    answer = req => startOf(req) ? restRowsResponse(req, page(20)) : json({}, { status: 503 });
    await act(async () => {
      if (mode === 'pull') list.onRefresh?.();
      else refocusScreens();
      list.onEndReached?.();
    });
    await flush();
    await flush();
    expect(inboxReads().slice(start).map(startOf)).toEqual([0]);
    expect(screenText()).toContain(ERROR_TITLE);
    expect(rowCount()).toBe(20);
    // Nothing is stuck: the next scroll reads the page after the current list.
    await act(async () => { list.onEndReached?.(); });
    await waitFor(() => getButton('Aviso 20: Detalle'));
    expect(inboxReads().slice(start).map(startOf)).toEqual([0, 20]);
    expect(rowCount()).toBe(40);
    expect(screenText()).not.toContain(ERROR_TITLE);
  });

  it('a short last page after a reload still ends pagination', async () => {
    await openWithFirstPage();
    const start = inboxReads().length;
    answer = req => startOf(req) ? restRowsResponse(req, page(120, 3)) : restRowsResponse(req, page(100));
    await act(async () => {
      list.onRefresh?.();
      list.onEndReached?.();
    });
    await flush();
    await waitFor(() => getButton('Aviso 100: Detalle'));
    expect(inboxReads().slice(start).map(startOf)).toEqual([0]);
    expect(rowCount()).toBe(20);
    await act(async () => { list.onEndReached?.(); });
    await waitFor(() => getButton('Aviso 122: Detalle'));
    expect(rowCount()).toBe(23);
    await act(async () => { list.onEndReached?.(); });
    await flush();
    expect(inboxReads().slice(start).map(startOf)).toEqual([0, 120]);
    expect(rowCount()).toBe(23);
  });
});

// TG-264 (R1 of the review of #1724): two reloads overlap. Only the newest reload owns the list:
// the older one finishing (with rows or an error) must not release the lock while the newer one
// is still pending. The end-of-list callback kept from the render before both reloads still sees
// loading as false, so only the lock stops it.
describe('two overlapping reloads (TG-264)', () => {
  it.each(['success', 'error'])('the older reload ending with %s does not release the newer one', async result => {
    await openWithFirstPage();
    const keptEndReached = list.onEndReached;
    expect(keptEndReached).toBeTypeOf('function');
    const older = deferred();
    const newer = deferred();
    const reloads = [older, newer];
    const start = inboxReads().length;
    answer = req => startOf(req) ? restRowsResponse(req, page(20)) : reloads.shift()!.promise;

    await act(async () => { list.onRefresh?.(); });
    await flush();
    await act(async () => { refocusScreens(); });
    await flush();
    expect(inboxReads().slice(start).map(startOf)).toEqual([0, 0]);

    // The older reload answers while the newer one is still pending.
    await act(async () => {
      older.release(result === 'success' ? json(page(300)) : json({}, { status: 503 }));
    });
    await flush();
    await flush();

    // The callback from before both reloads sends no page over the newer reload.
    await act(async () => { keptEndReached?.(); });
    await flush();
    expect(inboxReads().slice(start).map(startOf)).toEqual([0, 0]);

    // The newer reload's rows are the ones on screen.
    await act(async () => { newer.release(json(page(100))); });
    await waitFor(() => getButton('Aviso 100: Detalle'));
    expect(rowCount()).toBe(20);
    expect(getButton('Aviso 119: Detalle')).toBeTruthy();
    expect(screenText()).not.toContain(ERROR_TITLE);

    // Paging works normally after it.
    await act(async () => { list.onEndReached?.(); });
    await waitFor(() => getButton('Aviso 20: Detalle'));
    expect(inboxReads().slice(start).map(startOf)).toEqual([0, 0, 120]);
    expect(rowCount()).toBe(40);
  });
});
