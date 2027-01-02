// ============================================================
// The driver inbox when the list read fails (TG-223).
//
// The list and the unread count are read separately. When the first page of the list failed, the
// screen said «Sin notificaciones» next to an unread badge and the «Desliza para cargarla» hint.
// Now a failed first page shows an error with Reintentar (pull to refresh still works), a real empty
// page still shows «Sin notificaciones», a failed refresh or next page keeps the rows already
// shown (each with its own notice), the tabs and pull to refresh stay while a page loads, and only
// the newest read of the focused inbox, for the current account, session and filter, reaches the
// screen. Real screen, store, service and supabase-js; only the HTTP answers, AppState and the
// focus of each mounted screen are faked.
// ============================================================

import { act, createElement } from 'react';
import { AppState, type AppStateStatus, type FlatListProps } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications';
import { isUnreadCount, unreadCountResponse } from './unreadCountFake';

type ListProps = FlatListProps<unknown>;
const nativeList = vi.hoisted(() => ({ props: null as ListProps | null }));
// Observe the refresh control and the end of the list while rendering the installed FlatList itself.
vi.mock('react-native', async (original) => {
  const actual = await original<typeof import('react-native')>();
  return {
    ...actual,
    FlatList: (props: ListProps) => {
      nativeList.props = props;
      return createElement('div', { 'data-testid': 'inbox-native-list' },
        createElement(actual.FlatList<unknown>, props));
    },
  };
});

interface FocusEntry { effect: () => void | (() => void); cleanup: void | (() => void); focused: boolean }
const focus = vi.hoisted(() => ({ entries: new Set<FocusEntry>() }));
// The shared expo-router stub never blurs a screen. Here a screen can be covered by another one
// pushed on top (blur), as in a stack: two inboxes can be mounted at once.
vi.mock('expo-router', async (original) => {
  const actual = await original<typeof import('expo-router')>();
  const { useEffect } = await import('react');
  return {
    ...actual,
    useFocusEffect(effect: () => void | (() => void)) {
      useEffect(() => {
        const entry: FocusEntry = { effect, cleanup: effect(), focused: true };
        focus.entries.add(entry);
        return () => {
          focus.entries.delete(entry);
          if (entry.focused && typeof entry.cleanup === 'function') entry.cleanup();
        };
      }, [effect]);
    },
  };
});

const A = '11111111-1111-4111-8111-111111111111';
const B = '44444444-4444-4444-8444-444444444444';

const ERROR_TITLE = 'No se pudieron cargar las notificaciones';
const EMPTY = 'Sin notificaciones';
const HINT = 'Desliza para cargar';
const REFRESH_ERROR = 'No se pudieron actualizar las notificaciones.';
const MORE_ERROR = 'No se pudieron cargar más notificaciones.';

interface Row {
  id: string; user_id: string; title: string; body: string; type: string; read: boolean; data: null; created_at: string;
}

function row(id: string, title: string, read = false, user = A, minute = 0): Row {
  const created = new Date(Date.parse('2026-12-12T12:00:00Z') - minute * 60_000).toISOString();
  return { id, user_id: user, title, body: `${title} body`, type: 'system', read, data: null, created_at: created };
}

const UNREAD = row('n1', 'Unread notice');
const READ = row('n2', 'Read notice', true);
const LATER = row('n3', 'Later notice');
const STALE = row('n4', 'Stale notice', true);

type Answer = Response | Promise<Response>;
interface ListRead { req: FakeRequest; account: string | null; filter: 'all' | 'unread'; offset: number }

let backend: FakeSupabase;
let reads: ListRead[];
let answerList: (read: ListRead) => Answer;
let answerCount: (account: string | null) => Answer;
let appStateHandlers: Set<(state: AppStateStatus) => void>;

const unavailable = () => json({ message: 'List unavailable' }, { status: 503 });

function accountOf(req: FakeRequest): string | null {
  const payload = req.headers.authorization?.replace(/^Bearer /, '').split('.')[1];
  if (!payload) return null;
  try {
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).sub ?? null;
  } catch {
    return null;
  }
}

/** A promise the test answers later, and the list where its answer waits. */
function hold(held: ((response: Response) => void)[]): Promise<Response> {
  return new Promise<Response>((resolve) => held.push(resolve));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  reads = [];
  answerCount = () => unreadCountResponse(0);
  answerList = () => json([]);
  backend.onPath('/rest/v1/notifications', (req) => {
    const account = accountOf(req);
    if (isUnreadCount(req)) return answerCount(account);
    const query = new URL(req.path, 'https://screen.test').searchParams;
    const read: ListRead = {
      req,
      account,
      filter: query.get('read') === 'eq.false' ? 'unread' : 'all',
      offset: Number(query.get('offset') ?? 0),
    };
    reads.push(read);
    return answerList(read);
  });
  await backend.signIn({ id: A });
  useAuthStore.setState({ user: { id: A } as never, sessionUserId: undefined });
  useNotificationStore.getState().reset();
  nativeList.props = null;
  // Every mounted screen hears the app come back, as from AppState.
  appStateHandlers = new Set();
  vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandlers.add(handler as (state: AppStateStatus) => void);
    return { remove: () => appStateHandlers.delete(handler as (state: AppStateStatus) => void) } as never;
  });
});

afterEach(() => vi.restoreAllMocks());

/** Pull to refresh, as the person does: through the RefreshControl the list has now. */
async function pullToRefresh(): Promise<void> {
  const list = document.querySelector('[data-testid="inbox-native-list"]');
  expect(list, 'the list, with its RefreshControl, is on screen').not.toBeNull();
  const refresh = nativeList.props?.refreshControl?.props.onRefresh;
  expect(refresh).toBeTypeOf('function');
  await act(async () => { await refresh!(); });
}

/** The app back in the foreground: every mounted inbox hears it, and a focused one reads again. */
async function foreground(): Promise<void> {
  await act(async () => { for (const handler of [...appStateHandlers]) handler('active'); });
  await flush();
}

/** Another screen pushed on top: every screen mounted now loses focus. */
async function coverScreens(): Promise<void> {
  await act(async () => {
    for (const entry of focus.entries) {
      if (!entry.focused) continue;
      entry.focused = false;
      if (typeof entry.cleanup === 'function') entry.cleanup();
    }
  });
  await flush();
}

/** The end of the list reached, as FlatList reports it. */
async function reachEnd(): Promise<void> {
  await act(async () => { nativeList.props?.onEndReached?.({ distanceFromEnd: 0 }); });
  await flush();
}

async function openInbox(): Promise<void> {
  await renderScreen(NotificationsScreen);
  await waitFor(() => expect(reads.length).toBeGreaterThan(0), 2000);
  await waitFor(() => expect(useNotificationStore.getState().isLoading).toBe(false), 2000);
  await flush();
}

function storeIds(): string[] {
  return useNotificationStore.getState().notifications.map((n) => n.id);
}

describe('the first page fails (TG-223)', { timeout: 30_000 }, () => {
  it('shows an error with Reintentar, not «Sin notificaciones», with one unread counted, and Reintentar loads it', async () => {
    answerCount = () => unreadCountResponse(1, ['n1']);
    answerList = unavailable;
    await openInbox();
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1), 2000);

    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    expect(screenText()).not.toContain(EMPTY);
    // The hint about unread notifications to scroll to needs a page that loaded.
    expect(screenText()).not.toContain(HINT);
    // The error is inside the list: pull to refresh is still there.
    expect(document.querySelector('[data-testid="inbox-native-list"]')?.textContent).toContain(ERROR_TITLE);

    answerList = () => json([UNREAD]);
    const before = reads.length;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain(UNREAD.title), 2000);
    expect(reads.length).toBe(before + 1);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(screenText()).not.toContain(EMPTY);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
    expect(useNotificationStore.getState().unreadCount).toBe(1);
  });

  it('shows the error with a count of zero too (read notifications can exist), and pull to refresh loads them', async () => {
    answerCount = () => unreadCountResponse(0);
    answerList = unavailable;
    await openInbox();

    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    expect(screenText()).not.toContain(EMPTY);

    answerList = () => json([READ]);
    const before = reads.length;
    await pullToRefresh();
    await waitFor(() => expect(screenText()).toContain(READ.title), 2000);
    expect(reads.length).toBe(before + 1);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(screenText()).not.toContain(EMPTY);
    expect(storeIds()).toEqual([READ.id]);
  });

  it('stays on the error when the retry fails again', async () => {
    answerList = unavailable;
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);

    await press(getButton('Reintentar'));
    await waitFor(() => expect(useNotificationStore.getState().isLoading).toBe(false), 2000);
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    expect(screenText()).not.toContain(EMPTY);
  });

  it.each([
    ['en', "Couldn't load notifications", 'Retry'],
    ['pt', 'Não foi possível carregar as notificações', 'Tentar novamente'],
  ])('is in the app language (%s)', async (language, title, retry) => {
    await i18n.changeLanguage(language);
    answerList = unavailable;
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(title), 2000);
    expect(getButton(retry)).toBeTruthy();
  });
});

describe('a page that loaded (TG-223)', { timeout: 30_000 }, () => {
  it('still says «Sin notificaciones» for a real empty page', async () => {
    answerCount = () => unreadCountResponse(0);
    answerList = () => json([]);
    await openInbox();

    await waitFor(() => expect(screenText()).toContain(EMPTY), 2000);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
  });

  it('keeps the rows when a refresh fails, says so, and a working retry clears it', async () => {
    answerList = () => json([UNREAD]);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(UNREAD.title), 2000);

    answerList = unavailable;
    await pullToRefresh();
    await waitFor(() => expect(screenText()).toContain(REFRESH_ERROR), 2000);
    expect(screenText()).toContain(UNREAD.title);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(screenText()).not.toContain(EMPTY);
    expect(storeIds()).toEqual([UNREAD.id]);

    answerList = () => json([LATER, UNREAD]);
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain(LATER.title), 2000);
    expect(screenText()).not.toContain(REFRESH_ERROR);
    expect(storeIds()).toEqual([LATER.id, UNREAD.id]);
  });

  it('keeps a confirmed empty page when its refresh fails, with the notice and one Reintentar', async () => {
    answerList = () => json([]);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(EMPTY), 2000);

    answerList = unavailable;
    await pullToRefresh();
    await waitFor(() => expect(screenText()).toContain(REFRESH_ERROR), 2000);
    expect(screenText()).toContain(EMPTY);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(queryAllButtons('Reintentar')).toHaveLength(1);
  });

  it('keeps a failed next page apart from the first page, without retrying it on every scroll', async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => row(`p${i}`, `Page notice ${i}`, true, A, i));
    const extra = row('p20', 'Page notice 20', true, A, 20);
    let page2: () => Answer = unavailable;
    answerList = (read) => (read.offset === 0 ? json(page1) : page2());
    await openInbox();
    await waitFor(() => expect(storeIds()).toHaveLength(20), 2000);

    await reachEnd();
    await waitFor(() => expect(screenText()).toContain(MORE_ERROR), 2000);
    expect(screenText()).toContain('Page notice 0');
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(screenText()).not.toContain(EMPTY);
    expect(storeIds()).toHaveLength(20);

    // Scrolling to the end again does not ask again: the person retries.
    const nextPageReads = () => reads.filter((r) => r.offset === 20).length;
    const asked = nextPageReads();
    expect(asked).toBeGreaterThan(0);
    await reachEnd();
    await reachEnd();
    expect(nextPageReads()).toBe(asked);

    page2 = () => json([extra]);
    await press(getButton('Reintentar'));
    await waitFor(() => expect(storeIds()).toHaveLength(21), 2000);
    expect(nextPageReads()).toBe(asked + 1);
    expect(screenText()).not.toContain(MORE_ERROR);
  });
});

describe('two failures and reads on their way (TG-223)', { timeout: 30_000 }, () => {
  const page1 = Array.from({ length: 20 }, (_, i) => row(`p${i}`, `Page notice ${i}`, true, A, i));
  const extra = row('p20', 'Page notice 20', true, A, 20);
  const nextPageReads = () => reads.filter((r) => r.offset === 20).length;

  it('keeps the refresh notice when the next page fails too, and each Reintentar retries its own page', async () => {
    let firstFails = false;
    let page2: () => Answer = unavailable;
    answerList = (read) => (read.offset === 0 ? (firstFails ? unavailable() : json(page1)) : page2());
    await openInbox();
    await waitFor(() => expect(storeIds()).toHaveLength(20), 2000);

    firstFails = true;
    await pullToRefresh();
    await waitFor(() => expect(screenText()).toContain(REFRESH_ERROR), 2000);
    await reachEnd();
    await waitFor(() => expect(screenText()).toContain(MORE_ERROR), 2000);
    expect(screenText()).toContain(REFRESH_ERROR);
    const retries = queryAllButtons('Reintentar');
    expect(retries).toHaveLength(2);

    // The list footer's Reintentar asks for the next page only.
    page2 = () => json([extra]);
    const firstPageReads = reads.filter((r) => r.offset === 0).length;
    await press(retries[1]!);
    await waitFor(() => expect(storeIds()).toHaveLength(21), 2000);
    expect(screenText()).not.toContain(MORE_ERROR);
    expect(screenText()).toContain(REFRESH_ERROR);
    expect(reads.filter((r) => r.offset === 0).length).toBe(firstPageReads);
  });

  it('asks for no next page while a first page is on its way, and for one next page at a time', async () => {
    const heldFirst: ((response: Response) => void)[] = [];
    const heldNext: ((response: Response) => void)[] = [];
    let holdFirst = false;
    answerList = (read) => read.offset === 0 ? (holdFirst ? hold(heldFirst) : json(page1)) : hold(heldNext);
    await openInbox();
    await waitFor(() => expect(storeIds()).toHaveLength(20), 2000);
    const before = nextPageReads();

    holdFirst = true;
    await foreground();
    await waitFor(() => expect(heldFirst).toHaveLength(1), 2000);
    await reachEnd();
    expect(nextPageReads()).toBe(before);

    await act(async () => { heldFirst[0]!(json(page1)); });
    await waitFor(() => expect(useNotificationStore.getState().isLoading).toBe(false), 2000);
    await reachEnd();
    await waitFor(() => expect(nextPageReads()).toBe(before + 1), 2000);
    await reachEnd();
    await reachEnd();
    expect(nextPageReads()).toBe(before + 1);

    await act(async () => { for (const resolve of heldNext.splice(0)) resolve(json([extra])); });
    await waitFor(() => expect(storeIds()).toHaveLength(21), 2000);
    expect(new Set(storeIds()).size).toBe(21);
  });

  it('keeps the filter tabs and pull to refresh while a page loads', async () => {
    const heldUnread: ((response: Response) => void)[] = [];
    let unreadFails = false;
    answerList = (read) => read.filter === 'all'
      ? json([READ])
      : unreadFails ? unavailable() : hold(heldUnread);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(READ.title), 2000);

    // A filter switch on its way: the tabs and the list are there, the other filter's rows are not.
    await press(getByText('No leídas'));
    await waitFor(() => expect(heldUnread).toHaveLength(1), 2000);
    expect(getByText('Todas')).toBeTruthy();
    expect(document.querySelector('[data-testid="inbox-native-list"]')).not.toBeNull();
    expect(screenText()).not.toContain(READ.title);
    unreadFails = true;
    await act(async () => { heldUnread.splice(0)[0]!(unavailable()); });
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);

    // A pull to refresh from the error, still on its way: the list stays under the driver's finger.
    unreadFails = false;
    const refresh = nativeList.props?.refreshControl?.props.onRefresh;
    expect(refresh).toBeTypeOf('function');
    let pulled: Promise<unknown> = Promise.resolve();
    await act(async () => { pulled = Promise.resolve(refresh!()); });
    await waitFor(() => expect(heldUnread).toHaveLength(1), 2000);
    expect(document.querySelector('[data-testid="inbox-native-list"]')).not.toBeNull();
    expect(getByText('Todas')).toBeTruthy();
    await act(async () => { heldUnread.splice(0)[0]!(json([UNREAD])); await pulled; });
    await waitFor(() => expect(screenText()).toContain(UNREAD.title), 2000);
    expect(screenText()).not.toContain(ERROR_TITLE);
  });
});

describe('two inboxes mounted (TG-223)', { timeout: 30_000 }, () => {
  it('the inbox underneath never writes over the one on top', async () => {
    const heldUnread: ((response: Response) => void)[] = [];
    let holdUnread = false;
    answerList = (read) => read.filter === 'unread'
      ? holdUnread ? hold(heldUnread) : json([UNREAD])
      : json([READ]);
    const under = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(under.container.textContent).toContain(READ.title), 2000);
    holdUnread = true;
    await press(getByText('No leídas'));
    await waitFor(() => expect(heldUnread.length).toBeGreaterThan(0), 2000);

    // A promo notification opens home, which is pushed on top; its bell opens a second inbox.
    await coverScreens();
    const top = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(top.container.textContent).toContain(READ.title), 2000);

    // The read the covered inbox started answers now.
    await act(async () => { for (const resolve of heldUnread.splice(0)) resolve(json([UNREAD])); });
    await flush();
    expect(top.container.textContent).toContain(READ.title);
    expect(top.container.textContent).not.toContain(UNREAD.title);

    // Back in the foreground, only the inbox on top reads.
    holdUnread = false;
    const unreadReads = reads.filter((r) => r.filter === 'unread').length;
    await foreground();
    await waitFor(() => expect(useNotificationStore.getState().isLoading).toBe(false), 2000);
    await flush();
    expect(reads.filter((r) => r.filter === 'unread').length).toBe(unreadReads);
    expect(top.container.textContent).toContain(READ.title);
    expect(top.container.querySelector('[data-testid="inbox-native-list"]')).not.toBeNull();
    expect(storeIds()).toEqual([READ.id]);
  });
});

describe('replies that arrive late (TG-223)', { timeout: 30_000 }, () => {
  it('a late failure does not replace a newer page', async () => {
    answerList = () => json([UNREAD]);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(UNREAD.title), 2000);

    const held: ((response: Response) => void)[] = [];
    answerList = () => hold(held);
    await foreground();
    await waitFor(() => expect(held).toHaveLength(1), 2000);
    await foreground();
    await waitFor(() => expect(held).toHaveLength(2), 2000);

    await act(async () => { held[1]!(json([LATER, UNREAD])); });
    await waitFor(() => expect(screenText()).toContain(LATER.title), 2000);
    await act(async () => { held[0]!(unavailable()); });
    await flush();

    expect(screenText()).toContain(LATER.title);
    expect(screenText()).not.toContain(REFRESH_ERROR);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(storeIds()).toEqual([LATER.id, UNREAD.id]);
  });

  it('a late page does not replace a newer failure, nor the rows it kept', async () => {
    answerList = () => json([UNREAD]);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(UNREAD.title), 2000);

    const held: ((response: Response) => void)[] = [];
    answerList = () => hold(held);
    await foreground();
    await waitFor(() => expect(held).toHaveLength(1), 2000);
    await foreground();
    await waitFor(() => expect(held).toHaveLength(2), 2000);

    await act(async () => { held[1]!(unavailable()); });
    await flush();
    await act(async () => { held[0]!(json([STALE])); });
    await flush();

    expect(screenText()).not.toContain(STALE.title);
    expect(storeIds()).toEqual([UNREAD.id]);
    expect(screenText()).toContain(UNREAD.title);
    await waitFor(() => expect(screenText()).toContain(REFRESH_ERROR), 2000);
  });
});

describe('another filter (TG-223)', { timeout: 30_000 }, () => {
  it('a late page of «Todas» does not replace «No leídas»', async () => {
    const heldAll: ((response: Response) => void)[] = [];
    let holdAll = false;
    answerList = (read) => read.filter === 'unread'
      ? json([UNREAD])
      : holdAll ? hold(heldAll) : json([READ, UNREAD]);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(READ.title), 2000);

    holdAll = true;
    await foreground();
    await waitFor(() => expect(heldAll.length).toBeGreaterThan(0), 2000);
    await press(getByText('No leídas'));
    await waitFor(() => expect(storeIds()).toEqual([UNREAD.id]), 2000);
    await waitFor(() => expect(screenText()).not.toContain(READ.title), 2000);

    await act(async () => { for (const resolve of heldAll.splice(0)) resolve(json([STALE, READ, UNREAD])); });
    await flush();
    expect(screenText()).not.toContain(STALE.title);
    expect(screenText()).not.toContain(READ.title);
    expect(storeIds()).toEqual([UNREAD.id]);
  });

  it('«Marcar todo leído» empties «No leídas» at once', async () => {
    let marked = false;
    answerCount = () => unreadCountResponse(marked ? 0 : 1, marked ? [] : ['n1']);
    answerList = ({ req }) => {
      if (req.method === 'PATCH') { marked = true; return new Response(null, { status: 204 }); }
      return json(marked ? [] : [UNREAD]);
    };
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(UNREAD.body));
    await press(getByText('No leídas'));
    await waitFor(() => expect(reads.some((read) => read.filter === 'unread')).toBe(true));
    await waitFor(() => expect(screenText()).toContain(UNREAD.body));
    await press(getByText('Marcar todo leído'));
    await waitFor(() => expect(screenText()).not.toContain(UNREAD.body));
    expect(marked).toBe(true);
  });

  it('and a late answer does not empty «Todas», opened meanwhile', async () => {
    let marked = false;
    let answerMark = () => undefined as void;
    answerCount = () => unreadCountResponse(marked ? 0 : 1, marked ? [] : ['n1']);
    answerList = ({ req, filter }) => {
      if (req.method === 'PATCH') {
        return new Promise<Response>((resolve) => { answerMark = () => { marked = true; resolve(new Response(null, { status: 204 })); }; });
      }
      return json(filter === 'unread' ? (marked ? [] : [UNREAD]) : [{ ...UNREAD, read: marked }, READ]);
    };
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(READ.body));
    await press(getByText('No leídas'));
    await waitFor(() => expect(screenText()).not.toContain(READ.body));
    await press(getByText('Marcar todo leído'));
    await press(getByText('Todas'));
    await waitFor(() => expect(screenText()).toContain(READ.body));
    const before = reads.length;
    await act(async () => { answerMark(); });
    await flush();
    expect(screenText()).toContain(READ.body);
    expect(useNotificationStore.getState().listView).toBe(`${A}:all`);
    expect(reads.slice(before).filter((read) => read.filter === 'unread')).toEqual([]);
  });

  // TG-513: with less than half a second between the two taps, «Todas» was asked for before the server had
  // marked anything and answered after: its rows put back every unread dot, and the button with them.
  it('«Todas» asked for before the mark was kept, and answered after it, does not show its rows unread', async () => {
    let marked = false;
    let answerMark = () => undefined as void;
    let answerAll: (() => void) | null = null;
    answerCount = () => unreadCountResponse(marked ? 0 : 1, marked ? [] : ['n1']);
    answerList = ({ req, filter }) => {
      if (req.method === 'PATCH') {
        return new Promise<Response>((resolve) => { answerMark = () => { marked = true; resolve(new Response(null, { status: 204 })); }; });
      }
      // What the server had when it was asked, however late it arrives.
      const rows = json(filter === 'unread' ? (marked ? [] : [UNREAD]) : [{ ...UNREAD, read: marked }, READ]);
      if (filter === 'all' && holdAll) {
        holdAll = false;
        return new Promise<Response>((resolve) => { answerAll = () => resolve(rows); });
      }
      return rows;
    };
    let holdAll = false;
    await openInbox();
    await press(getByText('No leídas'));
    await waitFor(() => expect(screenText()).not.toContain(READ.body));
    holdAll = true;
    await press(getByText('Marcar todo leído'));
    await press(getByText('Todas'));
    await waitFor(() => expect(answerAll).not.toBeNull());
    await act(async () => { answerMark(); });
    await flush();
    await act(async () => { answerAll!(); });
    await waitFor(() => expect(screenText()).toContain(READ.body));
    await flush();
    expect(useNotificationStore.getState().notifications.map(({ id, read }) => [id, read])).toEqual([[UNREAD.id, true], [READ.id, true]]);
    expect(screenText()).not.toContain('Marcar todo leído');
  });

  it('a failed «No leídas» shows the error, not the rows of «Todas», which come back with «Todas»', async () => {
    let unreadFails = true;
    let allFails = false;
    answerList = (read) => read.filter === 'unread'
      ? unreadFails ? unavailable() : json([UNREAD])
      : allFails ? unavailable() : json([READ]);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(READ.title), 2000);

    await press(getByText('No leídas'));
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    expect(screenText()).not.toContain(READ.title);
    expect(screenText()).not.toContain(EMPTY);

    // Back to «Todas»: its rows were confirmed in this session, and a failed refresh keeps them.
    allFails = true;
    await press(getByText('Todas'));
    await waitFor(() => expect(screenText()).toContain(REFRESH_ERROR), 2000);
    expect(screenText()).toContain(READ.title);
    expect(screenText()).not.toContain(ERROR_TITLE);

    // «No leídas» again, now answering: its error is gone.
    unreadFails = false;
    await press(getByText('No leídas'));
    await waitFor(() => expect(screenText()).toContain(UNREAD.title), 2000);
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(screenText()).not.toContain(REFRESH_ERROR);
    expect(screenText()).not.toContain(READ.title);
  });
});

describe('a closed inbox (TG-223)', { timeout: 30_000 }, () => {
  it('a page that answers after the screen closed does not land under the next visit\'s filter', async () => {
    const heldUnread: ((response: Response) => void)[] = [];
    answerList = (read) => read.filter === 'unread' ? hold(heldUnread) : json([READ]);
    const first = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain(READ.title), 2000);
    await press(getByText('No leídas'));
    await waitFor(() => expect(heldUnread.length).toBeGreaterThan(0), 2000);
    await first.unmount();
    expect(useNotificationStore.getState().isLoading).toBe(false);

    // Opened again: «Todas», whose page answers.
    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain(READ.title), 2000);
    await act(async () => { for (const resolve of heldUnread.splice(0)) resolve(json([UNREAD])); });
    await flush();
    expect(screenText()).toContain(READ.title);
    expect(screenText()).not.toContain(UNREAD.title);
    expect(storeIds()).toEqual([READ.id]);
  });
});

describe('another session (TG-223)', { timeout: 30_000 }, () => {
  async function switchTo(account: string) {
    await backend.signIn({ id: account });
    await act(async () => {
      useNotificationStore.getState().bindOwner(account);
      const { sessionGeneration } = useAuthStore.getState();
      useAuthStore.setState({ user: { id: account } as never, sessionUserId: account, sessionGeneration: sessionGeneration + 1 });
    });
    await flush();
  }

  it('rows read for one account do not show for another, even if the first count failed', async () => {
    // The count fails, so nothing binds the store to A: binding B must drop the unbound page.
    answerCount = () => unavailable();
    const heldB: ((response: Response) => void)[] = [];
    answerList = (read) => read.account === A ? json([row('a1', 'NOTICE_A')]) : hold(heldB);
    await openInbox();
    await waitFor(() => expect(screenText()).toContain('NOTICE_A'), 2000);
    expect(useNotificationStore.getState().unreadOwner).toBeNull();

    await backend.signIn({ id: B });
    await act(async () => { useAuthStore.setState({ user: { id: B } as never }); });
    await waitFor(() => expect(heldB.length).toBeGreaterThan(0), 2000);
    expect(useNotificationStore.getState().unreadOwner).toBe(B);
    expect(storeIds()).toEqual([]);
    expect(screenText()).not.toContain('NOTICE_A');

    await act(async () => { for (const resolve of heldB.splice(0)) resolve(json([row('b1', 'NOTICE_B', false, B)])); });
    await waitFor(() => expect(screenText()).toContain('NOTICE_B'), 2000);
    expect(screenText()).not.toContain('NOTICE_A');
  });

  it('the previous account\'s error does not stay while another account\'s session loads', async () => {
    answerList = unavailable;
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    await waitFor(() => expect(useNotificationStore.getState().unreadOwner).toBe(A), 2000);

    // B's session starts while its profile is on its way: the auth store still has A (TG-164).
    await act(async () => {
      useNotificationStore.getState().bindOwner(B);
      const { sessionGeneration } = useAuthStore.getState();
      useAuthStore.setState({ sessionUserId: B, sessionGeneration: sessionGeneration + 1 });
    });
    await flush();
    expect(screenText()).not.toContain(ERROR_TITLE);
    expect(screenText()).not.toContain(EMPTY);
  });

  it('never shows the previous account\'s rows, whether its own page fails or a late one arrives', async () => {
    const heldA: ((response: Response) => void)[] = [];
    let holdA = false;
    let bFails = true;
    let aFails = false;
    answerList = (read) => {
      if (read.account === A) return holdA ? hold(heldA) : aFails ? unavailable() : json([row('a1', 'NOTICE_A')]);
      return bFails ? unavailable() : json([row('b1', 'NOTICE_B', false, B)]);
    };
    await openInbox();
    await waitFor(() => expect(screenText()).toContain('NOTICE_A'), 2000);
    await waitFor(() => expect(useNotificationStore.getState().unreadOwner).toBe(A), 2000);

    holdA = true;
    await foreground();
    await waitFor(() => expect(heldA.length).toBeGreaterThan(0), 2000);

    await switchTo(B);
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    expect(screenText()).not.toContain('NOTICE_A');
    expect(screenText()).not.toContain(EMPTY);

    // A's page, late: nothing of A reaches B's screen.
    await act(async () => { for (const resolve of heldA.splice(0)) resolve(json([row('a1', 'NOTICE_A')])); });
    await flush();
    expect(screenText()).not.toContain('NOTICE_A');
    expect(screenText()).toContain(ERROR_TITLE);
    expect(storeIds()).toEqual([]);

    bFails = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('NOTICE_B'), 2000);
    expect(screenText()).not.toContain(ERROR_TITLE);

    // Back to A, whose page now fails: an error, not A's earlier rows.
    holdA = false;
    aFails = true;
    await switchTo(A);
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE), 2000);
    expect(screenText()).not.toContain('NOTICE_A');
    expect(screenText()).not.toContain('NOTICE_B');
  });
});

describe('TG-223 · combined failures and a fresh visit', { timeout: 30000 }, () => {
  it('ends pull to refresh when the filter changes while the response is pending', async () => {
    const held: ((response: Response) => void)[] = [];
    await openInbox();
    answerList = read => read.filter === 'all' ? hold(held) : json([UNREAD]);
    await pullToRefresh();
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    expect(nativeList.props?.refreshControl?.props.refreshing).toBe(true);
    await press(getByText('No leídas'));
    await waitFor(() => expect(screenText()).toContain(UNREAD.title));
    expect(nativeList.props?.refreshControl?.props.refreshing).toBe(false);
    await act(async () => { for (const resolve of held) resolve(json([READ])); });
    expect(storeIds()).toEqual([UNREAD.id]);
  });

  it('releases only the loading indicator of the screen being closed', async () => {
    const held: ((response: Response) => void)[] = [];
    answerList = () => hold(held);
    const first = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    const count = held.length;
    const second = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(held.length).toBeGreaterThan(count));
    await first.unmount();
    expect(useNotificationStore.getState().isLoading).toBe(true);
    await second.unmount();
    expect(useNotificationStore.getState().isLoading).toBe(false);
    await act(async () => { for (const resolve of held) resolve(json([UNREAD])); });
    expect(storeIds()).toEqual([]);
  });

  it.each([true, false])('hides the previous view while the next profile loads, list succeeded = %s', async (success) => {
    answerCount = unavailable;
    answerList = success ? () => json([UNREAD]) : unavailable;
    await openInbox();
    await waitFor(() => expect(screenText()).toContain(success ? UNREAD.title : ERROR_TITLE));
    expect(useNotificationStore.getState().unreadOwner).toBeNull();
    await backend.signIn({ id: B });
    await act(async () => {
      useNotificationStore.getState().bindOwner(B);
      const { sessionGeneration } = useAuthStore.getState();
      useAuthStore.setState({ sessionUserId: B, sessionGeneration: sessionGeneration + 1 });
    });
    await flush();
    expect.soft(screenText()).not.toContain(UNREAD.title);
    expect.soft(screenText()).not.toContain(UNREAD.body);
    expect.soft(screenText()).not.toContain(ERROR_TITLE);
    expect.soft(queryAllButtons('Reintentar')).toHaveLength(0);
    expect.soft(screenText()).not.toContain('Marcar todo leído');
    answerCount = () => unreadCountResponse(0);
    answerList = unavailable;
    await act(async () => { useAuthStore.setState({ user: { id: B } as never }); });
    await waitFor(() => expect(screenText()).toContain(ERROR_TITLE));
    expect.soft(screenText()).not.toContain('Marcar todo leído');
  });

  it('does not paginate an old empty page on a failed new visit with one unread', async () => {
    const first = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain(EMPTY));
    await first.unmount();
    answerCount = () => unreadCountResponse(1, ['n1']);
    answerList = unavailable;
    await openInbox();
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1));
    await waitFor(() => expect(queryAllButtons('Reintentar')).toHaveLength(1));
    expect.soft(screenText()).not.toContain(EMPTY);
    expect.soft(screenText()).not.toContain(HINT);
    const before = reads.length;
    await reachEnd();
    expect.soft(reads.length).toBe(before);
    expect.soft(queryAllButtons('Reintentar')).toHaveLength(1);
    answerList = () => json([UNREAD]);
    await pullToRefresh();
    await waitFor(() => expect(screenText()).toContain(UNREAD.title));
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
  });
});
