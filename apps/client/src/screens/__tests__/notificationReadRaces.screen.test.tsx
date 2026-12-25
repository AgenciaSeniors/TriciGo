// ============================================================
// What was asked of the server before a notice was read shows it unread again when it answers late:
// the number came back to the bell of Home after «Marcar todo leído», and a notice opened and
// already marked turned unread on coming back. The late answer is asked for again, never used.
//
// The real screen, store and services. Only the server is fake, and it answers when the test says.
// ============================================================

import { act, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import type { AppNotification } from '@tricigo/types';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanupScreens, flush, getButton, getByText, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, router } from '@tricigo/screen-test/expo-router';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import { useRideStore } from '@/stores/ride.store';

type ListProps = {
  data: unknown[];
  keyExtractor: (item: unknown) => string;
  renderItem: (info: { item: unknown; index: number }) => ReactNode;
  onEndReached?: () => void;
  refreshControl?: ReactElement<{ onRefresh?: () => void }>;
};
/** The gestures of the inbox: jsdom has no layout, so nothing scrolls or pulls on its own. */
const list = vi.hoisted(() => ({ end: undefined as undefined | (() => void), pull: undefined as undefined | (() => void) }));
vi.mock('react-native', async (original) => {
  const actual = await original<typeof import('react-native')>();
  return {
    ...actual,
    FlatList: (props: ListProps) => {
      if (!isValidElement(props.refreshControl)) return createElement(actual.FlatList, props as never);
      list.end = props.onEndReached;
      list.pull = props.refreshControl.props.onRefresh;
      return createElement('div', null, props.data.map((item, index) =>
        createElement('div', { key: props.keyExtractor(item) }, props.renderItem({ item, index }))));
    },
  };
});
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

import NotificationsScreen from '../../../app/notifications/index';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;
const OTHER = { ...RIDER, id: '22222222-2222-4222-8222-222222222222' } as const;

/** Notices of the wallet: every one of them counts on Home. */
const notice = (n: number, read = false) => ({
  id: `n-${n}`, user_id: RIDER.id, type: 'payment', title: `Aviso ${n}`, body: 'Detalle', read, data: null,
  created_at: new Date(Date.UTC(2026, 11, 1) - n * 60_000).toISOString(),
});
const notices = (from: number, count: number, read = false) => Array.from({ length: count }, (_, i) => notice(from + i, read));

let backend: FakeSupabase;
let answer: (req: FakeRequest) => Response | Promise<Response>;
let mark: (req: FakeRequest) => Response | Promise<Response>;
let head: (req: FakeRequest) => Response | Promise<Response>;

const DONE = () => new Response(null, { status: 204 });
const count = (n: number) => new Response(null, { status: 200, headers: { 'Content-Range': `*/${n}` } });
const sent = (method: string) => backend.requests.filter((r) => r.method === method && r.path.startsWith('/rest/v1/notifications'));
/** Where the page asked for starts: 0 for the first one, or after the notice it names (n-19 → 20). */
const startOf = (r: FakeRequest) => Number(/id\.lt\."?n-(\d+)/.exec(decodeURIComponent(r.path))?.[1] ?? -1) + 1;
/** A page of the server: 20 of those rows from there on, after the ones it is told to skip. */
const pageOf = (rows: ReturnType<typeof notice>[], r: FakeRequest) => {
  const skipped = Number(/[?&]offset=(\d+)/.exec(r.path)?.[1] ?? 0);
  return restRowsResponse(r, rows.filter((n) => Number(n.id.slice(2)) >= startOf(r)).slice(skipped, skipped + 20));
};
const t = (key: string) => String(i18n.t(`notifications.${key}`, { ns: 'rider' }));
const row = (n: number) => getButton(`Aviso ${n}: Detalle`);
const isUnread = (n: number) => row(n).getAttribute('aria-valuetext') === t('unread_one');

function deferred() {
  let release!: (r: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release };
}

/** Every number the bell had from now on: a wrong one that lasts a moment is still a wrong one. */
function watchBell(): number[] {
  const seen: number[] = [];
  onTestFinished(useNotificationStore.subscribe((s, before) => { if (s.unreadCount !== before.unreadCount) seen.push(s.unreadCount); }));
  return seen;
}
const bell = () => useNotificationStore.getState().unreadCount;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('notification_center_enabled') ? [{ value: true }] : []));
  answer = (req) => restRowsResponse(req, []);
  mark = DONE;
  head = () => count(0);
  backend.onPath('/rest/v1/notifications', (req) =>
    req.method === 'HEAD' ? head(req) : req.method === 'PATCH' ? mark(req) : answer(req));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openInbox(rows: ReturnType<typeof notice>[]) {
  answer = (req) => restRowsResponse(req, rows);
  await renderScreen(NotificationsScreen);
  await waitFor(() => row(rows[0]!.id === 'n-0' ? 0 : 1));
}

describe('a count asked for before', () => {
  it('«Marcar todo leído» does not bring the number back to the bell', async () => {
    await openInbox([notice(1), notice(2)]);
    useNotificationStore.getState().setUnreadCount(2);

    // Opening the first one asks for the count again, and the server takes its time.
    const late = deferred();
    head = () => late.promise;
    await press(row(1));
    await waitFor(() => expect(sent('HEAD')).toHaveLength(1));
    answer = (req) => restRowsResponse(req, [notice(1, true), notice(2)]);
    await act(async () => refocusScreens());
    head = () => count(0);
    await press(getButton(t('mark_all_read')));
    await waitFor(() => expect(bell()).toBe(0));

    const seen = watchBell();
    await act(async () => late.release(count(1)));
    await flush();
    expect(seen).toEqual([]);
    expect(bell()).toBe(0);
  });

  it('a read on Home itself is asked for again', async () => {
    const late = deferred();
    head = () => late.promise;
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await waitFor(() => expect(sent('HEAD')).toHaveLength(1));
    await act(async () => useNotificationStore.getState().markAllRead());

    const seen = watchBell();
    head = () => count(0);
    await act(async () => late.release(count(2)));
    await flush();
    expect(seen).toEqual([]);
    expect(sent('HEAD')).toHaveLength(2);
  });

  it('a notice arrived does not take it off the bell', async () => {
    let arrive!: (n: AppNotification) => void;
    vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((_user, on) => { arrive = on; return { unsubscribe: () => undefined } as never; });
    const late = deferred();
    head = () => late.promise;
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await waitFor(() => expect(sent('HEAD')).toHaveLength(1));
    head = () => count(6);
    await act(async () => arrive(notice(9) as never));
    await waitFor(() => expect(bell()).toBe(6));

    const seen = watchBell();
    await act(async () => late.release(count(5)));
    await flush();
    expect(seen).toEqual([]);
  });

  it.each([
    ['the count after it fails', () => json({ message: 'down' }, { status: 503 }), 1],
    ['and what the server says now is what stays', () => count(4), 4],
  ])('and answered before the one of that notice does not take it off either: %s', async (_name, after, left) => {
    let arrive!: (n: AppNotification) => void;
    vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((_user, on) => { arrive = on; return { unsubscribe: () => undefined } as never; });
    const [before, newer] = [deferred(), deferred()];
    head = () => before.promise;
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await waitFor(() => expect(sent('HEAD')).toHaveLength(1));
    head = () => newer.promise;
    await act(async () => arrive(notice(9) as never));
    await waitFor(() => expect(sent('HEAD')).toHaveLength(2));
    expect(bell()).toBe(1);

    // The older one counted before the notice was there, and it is the first to answer.
    const seen = watchBell();
    head = after;
    await act(async () => before.release(count(0)));
    await flush();
    await act(async () => newer.release(after()));
    await flush();
    expect(seen).not.toContain(0);
    expect(bell()).toBe(left);
  });

  it('that already had the notice arriving does not count it twice', async () => {
    let arrive!: (n: AppNotification) => void;
    vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation((_user, on) => { arrive = on; return { unsubscribe: () => undefined } as never; });
    head = () => count(1);
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await waitFor(() => expect(bell()).toBe(1));
    await act(async () => arrive(notice(9) as never));
    await flush();
    expect(bell()).toBe(1);
  });

  it('is asked for again after «Marcar todo leído»: one that arrived meanwhile stays on the bell', async () => {
    await openInbox([notice(1), notice(2)]);
    const marking = deferred();
    mark = () => marking.promise;
    await press(getButton(t('mark_all_read')));
    head = () => count(1);
    await act(async () => useNotificationStore.getState().incrementUnread(notice(9) as never));
    await act(async () => marking.release(DONE()));
    await waitFor(() => expect(queryAllButtons(t('mark_all_read'))).toHaveLength(0));
    await flush();
    expect(bell()).toBe(1);
  });

  it('a newer one answered does not replace it', async () => {
    await openInbox([notice(1, true)]);
    const late = deferred();
    head = () => late.promise;
    await act(async () => { list.pull!(); });
    head = () => count(5);
    await act(async () => { list.pull!(); });
    await waitFor(() => expect(bell()).toBe(5));
    await act(async () => late.release(count(4)));
    await flush();
    expect(bell()).toBe(5);
  });

  it('is not asked for again once the account changed', async () => {
    await openInbox([notice(1), notice(2)]);
    const late = deferred();
    head = () => late.promise;
    await press(row(1));
    await waitFor(() => expect(sent('HEAD')).toHaveLength(1));
    await act(async () => {
      useNotificationStore.getState().reset();
      useNotificationStore.getState().setUnreadCount(4);
      useAuthStore.getState().setUser(OTHER as never);
    });
    await act(async () => late.release(count(1)));
    await flush();
    expect(sent('HEAD')).toHaveLength(1);
    expect(bell()).toBe(4);
  });
});

describe('a list asked for before', () => {
  it('a notice was marked does not turn it unread on coming back, and opening it does not wait', async () => {
    await openInbox([notice(1), notice(2)]);
    const marking = deferred();
    mark = () => marking.promise;
    await press(row(1));
    expect(router.push).toHaveBeenCalledTimes(1);

    // Back at once: the list is read before the server has the mark.
    const late = deferred();
    answer = () => late.promise;
    const before = sent('GET').length;
    await act(async () => refocusScreens());
    await waitFor(() => expect(sent('GET')).toHaveLength(before + 1));
    await act(async () => marking.release(DONE()));
    await waitFor(() => expect(isUnread(1)).toBe(false));

    const turned: boolean[] = [];
    onTestFinished(useNotificationStore.subscribe((s) => { turned.push(s.notifications.find((n) => n.id === 'n-1')!.read); }));
    answer = (req) => restRowsResponse(req, [notice(1, true), notice(2)]);
    await act(async () => late.release(json([notice(1), notice(2)])));
    await flush();
    expect(turned).not.toContain(false);
    expect([isUnread(1), isUnread(2)]).toEqual([false, true]);
    expect(sent('GET')).toHaveLength(before + 2);
  });

  it('the inbox was closed does not write over the one open now', async () => {
    await openInbox([notice(1), notice(2, true)]);
    const late = deferred();
    answer = () => late.promise;
    await press(getButton(t('unread')));
    await cleanupScreens();

    await openInbox([notice(1), notice(2, true)]);
    await act(async () => late.release(json([notice(1)])));
    await flush();
    expect(queryAllButtons(/^Aviso \d+: Detalle$/)).toHaveLength(2);
  });

  it('«Marcar todo leído» does not add a page of unread notices', async () => {
    await openInbox(notices(0, 20));
    const late = deferred();
    answer = () => late.promise;
    await act(async () => { list.end!(); });
    await press(getButton(t('mark_all_read')));
    await waitFor(() => expect(queryAllButtons(t('mark_all_read'))).toHaveLength(0));

    answer = (req) => restRowsResponse(req, notices(startOf(req), 5, true));
    await act(async () => late.release(json(notices(20, 5))));
    await waitFor(() => row(24));
    expect([20, 21, 22, 23, 24].filter(isUnread)).toEqual([]);
    expect(queryAllButtons(/^Aviso \d+: Detalle$/)).toHaveLength(25);
    expect(sent('GET').slice(-2).map(startOf)).toEqual([20, 20]);
  });

  it('a notice was marked skips none of «No leídas» in the next page', async () => {
    // The server leaves out what is read: after one is marked, the 21st unread is the 20th.
    let unread = notices(0, 25);
    answer = (req) => pageOf(unread, req);
    await renderScreen(NotificationsScreen);
    await press(getButton(t('unread')));
    await waitFor(() => row(19));

    const marking = deferred();
    mark = () => marking.promise;
    await press(row(3));
    const late = deferred();
    const serve = answer;
    answer = () => late.promise;
    await act(async () => { list.end!(); });
    unread = unread.filter((n) => n.id !== 'n-3');
    answer = serve;
    await act(async () => marking.release(DONE()));
    await act(async () => late.release(json(notices(20, 5))));
    await waitFor(() => row(24));
    expect(sent('GET').slice(-2).map(startOf)).toEqual([20, 20]);
    expect(queryAllButtons(/^Aviso \d+: Detalle$/).map((b) => b.getAttribute('aria-label'))).toEqual(
      unread.map((n) => `${n.title}: Detalle`),
    );
  });

  it.each(['was on its way', 'had not been asked for yet'])('a notice that arrives when the next page %s repeats no row', async (when) => {
    let all = notices(1, 25);
    const serve = (req: FakeRequest) => pageOf(all, req);
    const arrives = () => act(async () => {
      all = [notice(0), ...all];
      useNotificationStore.getState().incrementUnread(notice(0) as never);
    });
    await openInbox(all.slice(0, 20));
    const late = deferred();
    if (when === 'was on its way') {
      const page = json(all.slice(20));
      answer = () => late.promise;
      await act(async () => { list.end!(); });
      answer = serve;
      await arrives();
      await act(async () => late.release(page));
    } else {
      answer = serve;
      await arrives();
      await act(async () => { list.end!(); });
    }
    await waitFor(() => row(25));
    expect(queryAllButtons(/^Aviso \d+: Detalle$/).map((b) => b.getAttribute('aria-label'))).toEqual(
      notices(1, 25).map((n) => `${n.title}: Detalle`),
    );
  });

  it('a whole page of notices that arrives between two pages hides none of the old ones', async () => {
    let all = notices(100, 25);
    answer = (req) => pageOf(all, req);
    await renderScreen(NotificationsScreen);
    await waitFor(() => row(119));
    all = [...notices(80, 20), ...all];
    await act(async () => { list.end!(); });
    await waitFor(() => row(124));
    expect(queryAllButtons(/^Aviso \d+: Detalle$/)).toHaveLength(25);
  });
});
