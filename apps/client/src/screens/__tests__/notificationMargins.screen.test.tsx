// ============================================================
// TG-7: the inbox had its back button and title against the edge of the phone,
// and «Marcar todo leído» squeezed beside the title. It has the 20 dp margin and
// the 14 dp above the header of the other pages in every state, and its actions
// answer once, for the account that asked.
//
// jsdom applies no NativeWind class: what is measured here is inline.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, router } from '@tricigo/screen-test/expo-router';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';

/** The pull to refresh of the list on screen. */
const refreshing = vi.hoisted(() => ({ props: null as null | { refreshing: boolean; onRefresh: () => void | Promise<void> } }));
vi.mock('react-native', async (original) => ({
  ...(await original<typeof import('react-native')>()),
  RefreshControl: (props: NonNullable<typeof refreshing.props> & { children?: ReactNode }) => { refreshing.props = props; return props.children ?? null; },
}));

import NotificationsScreen from '../../../app/notifications/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', is_active: true } as const;
const OTHER = { ...RIDER, id: '22222222-2222-4222-8222-222222222222', full_name: 'Otra Persona' } as const;

const notice = (id: string, title: string, read: boolean) => ({
  id, user_id: RIDER.id, type: 'ride', title, body: 'Detalle', read,
  data: { type: 'ride', ride_id: `33333333-3333-4333-8333-33333333333${id}` },
  created_at: new Date().toISOString(),
});
const UNREAD = notice('1', 'Aviso nuevo', false);
const READ = notice('2', 'Aviso leído', true);

let backend: FakeSupabase;
let answer: (req: FakeRequest) => Response | Promise<Response>;
/** Answers the PATCH that marks notices as read. */
let mark: (req: FakeRequest) => Response | Promise<Response>;
/** Answers the count behind the number on Home. */
let head: (req: FakeRequest) => Response | Promise<Response>;
const marks = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/notifications'));

const t = (key: string) => String(i18n.t(`notifications.${key}`, { ns: 'rider' }));
const px = (value: string) => Number.parseFloat(value) || 0;

/** The space this screen puts at the left of an element, inside the safe area. */
function leftOf(element: Element): number {
  let sum = 0;
  for (let el: Element | null = element.parentElement; el && !el.matches('[data-testid="safe-area-view"]'); el = el.parentElement) {
    sum += px(getComputedStyle(el).paddingLeft) + px(getComputedStyle(el).marginLeft);
  }
  return sum;
}
const back = () => getButton(String(i18n.t('back', { ns: 'common' })));
const header = () => {
  const title = getByText(t('title'));
  let box = title.parentElement!;
  while (!px(getComputedStyle(box).paddingTop)) box = box.parentElement!;
  return box;
};

function deferred() {
  let release!: (r: Response) => void;
  const promise = new Promise<Response>((resolve) => { release = resolve; });
  return { promise, release };
}

beforeEach(async () => {
  setSafeAreaInsets({ top: 47, bottom: 34 });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  answer = (req) => restRowsResponse(req, []);
  mark = () => new Response(null, { status: 204 });
  head = () => new Response(null, { status: 200, headers: { 'Content-Range': '*/0' } });
  backend.onPath('/rest/v1/notifications', (req) => {
    if (req.method === 'HEAD') return head(req);
    return req.method === 'PATCH' ? mark(req) : answer(req);
  });
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

function expectPage() {
  expect(leftOf(back())).toBe(20);
  expect(px(getComputedStyle(header()).paddingTop)).toBe(14);
  // One header, and the title does not share its line with the action.
  expect(queryAllButtons(String(i18n.t('back', { ns: 'common' })))).toHaveLength(1);
  expect(header().textContent).toBe(t('title'));
}

describe('the margins of the inbox', () => {
  it('are the same while it loads, with notices, after a failure and empty', async () => {
    const first = deferred();
    answer = () => first.promise;
    await renderScreen(NotificationsScreen);
    expectPage();
    const skeleton = document.querySelector('[data-testid="safe-area-view"]')!.textContent;
    expect(skeleton).not.toContain(t('empty'));

    await act(async () => first.release(json([UNREAD, READ])));
    const row = await waitFor(() => getButton('Aviso nuevo: Detalle'));
    expectPage();
    // The row runs edge to edge; what it says lines up with the header.
    expect(leftOf(row) + px(getComputedStyle(row).paddingLeft)).toBe(20);
    expect(leftOf(getButton(t('all')))).toBe(20);

    answer = () => json({ message: 'upstream unavailable' }, { status: 503 });
    await act(async () => refocusScreens());
    const alert = await waitFor(() => document.querySelector('[role="alert"]') ?? (() => { throw new Error('no alert yet'); })());
    expect(leftOf(alert) + px(getComputedStyle(alert).marginLeft)).toBe(20);
    expectPage();

    answer = (req) => restRowsResponse(req, []);
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain(t('empty')));
    expectPage();
  });

  it('gives a full error the same page', async () => {
    answer = () => json({ message: 'upstream unavailable' }, { status: 503 });
    await renderScreen(NotificationsScreen);
    await waitFor(() => expect(screenText()).toContain(t('load_error_title')));
    expectPage();
    expect(queryAllButtons(t('mark_all_read'))).toHaveLength(0);
  });
});

describe.each(['es', 'en', 'pt'])('the actions of the inbox in %s', (lng) => {
  it('are 44 dp targets with a name, and the row wraps with large text', async () => {
    await i18n.changeLanguage(lng);
    answer = (req) => restRowsResponse(req, [UNREAD, READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso nuevo: Detalle'));
    const targets = [getButton(t('all')), getButton(t('unread')), getButton(t('mark_all_read'))];
    for (const target of targets) expect(px(getComputedStyle(target).minHeight)).toBeGreaterThanOrEqual(44);
    expect(getComputedStyle(targets[2]!.parentElement!).flexWrap).toBe('wrap');
    // Which filter is on, and which notice is new, without the color.
    expect(targets[0]!.getAttribute('aria-selected')).toBe('true');
    expect(targets[1]!.getAttribute('aria-selected')).toBe('false');
    expect(getButton('Aviso nuevo: Detalle').getAttribute('aria-valuetext')).toBe(t('unread_one'));
    // Empty, not missing: without the text, Android keeps saying the last one on a row that was read.
    expect(getButton('Aviso leído: Detalle').getAttribute('aria-valuetext')).toBe('');
  });

  it('has nothing to mark when everything is read', async () => {
    await i18n.changeLanguage(lng);
    answer = (req) => restRowsResponse(req, [READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));
    expect(queryAllButtons(t('mark_all_read'))).toHaveLength(0);
  });
});

describe('«Marcar todo leído»', () => {
  beforeEach(() => { answer = (req) => restRowsResponse(req, [UNREAD, READ]); });

  it('writes once for two taps, and works again after an error', async () => {
    const slow = deferred();
    mark = () => slow.promise;
    await renderScreen(NotificationsScreen);
    const action = await waitFor(() => getButton(t('mark_all_read')));
    await press(action);
    await press(action);
    expect(marks()).toHaveLength(1);
    await act(async () => slow.release(json({ message: 'upstream unavailable' }, { status: 503 })));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })));

    mark = () => new Response(null, { status: 204 });
    await press(getButton(t('mark_all_read')));
    await waitFor(() => expect(queryAllButtons(t('mark_all_read'))).toHaveLength(0));
    expect(marks()).toHaveLength(2);
    expect(marks().every((r) => r.path.includes(`user_id=eq.${RIDER.id}`))).toBe(true);
  });

  it('touches nothing of the account that came in meanwhile', async () => {
    const slow = deferred();
    mark = () => slow.promise;
    await renderScreen(NotificationsScreen);
    await press(await waitFor(() => getButton(t('mark_all_read'))));

    answer = (req) => restRowsResponse(req, [{ ...notice('3', 'Aviso de la otra cuenta', false), user_id: OTHER.id }]);
    await act(async () => {
      useNotificationStore.getState().reset();
      useNotificationStore.getState().setUnreadCount(4);
      useAuthStore.getState().setUser(OTHER as never);
    });
    await waitFor(() => getButton('Aviso de la otra cuenta: Detalle'));
    await act(async () => slow.release(new Response(null, { status: 204 })));

    expect(useNotificationStore.getState().unreadCount).toBe(4);
    expect(getButton('Aviso de la otra cuenta: Detalle').getAttribute('aria-valuetext')).toBe(t('unread_one'));
    expect(getButton(t('mark_all_read'))).toBeTruthy();
    expect(Toast.show).not.toHaveBeenCalled();
  });
});

describe('an answer for the account that left', () => {
  const signOut = () => act(async () => {
    useNotificationStore.getState().reset();
    useAuthStore.getState().setUser(null);
  });

  it('does not leave its notices for the next one', async () => {
    const slow = deferred();
    let asked!: FakeRequest;
    answer = (req) => { asked = req; return slow.promise; };
    const { unmount } = await renderScreen(NotificationsScreen);
    await waitFor(() => expect(asked).toBeDefined());
    await unmount();
    await signOut();
    await act(async () => slow.release(restRowsResponse(asked, [UNREAD])));
    expect(useNotificationStore.getState().notifications).toHaveLength(0);
  });

  it('lets the next one mark its own as read, and says it is on its way', async () => {
    const slow = deferred();
    mark = (req) => (req.path.includes(RIDER.id) ? slow.promise : new Response(null, { status: 204 }));
    answer = (req) => restRowsResponse(req, [UNREAD]);
    await renderScreen(NotificationsScreen);
    await press(await waitFor(() => getButton(t('mark_all_read'))));
    expect(getButton(t('mark_all_read')).getAttribute('aria-busy')).toBe('true');
    expect(isDisabled(getButton(t('mark_all_read')))).toBe(true);

    answer = (req) => restRowsResponse(req, [{ ...notice('3', 'Aviso de la otra cuenta', false), user_id: OTHER.id }]);
    await act(async () => {
      useNotificationStore.getState().reset();
      useAuthStore.getState().setUser(OTHER as never);
    });
    await waitFor(() => getButton('Aviso de la otra cuenta: Detalle'));
    expect(isDisabled(getButton(t('mark_all_read')))).toBe(false);
    await press(getButton(t('mark_all_read')));
    expect(marks().map((r) => r.path.includes(OTHER.id))).toEqual([false, true]);
    await waitFor(() => expect(queryAllButtons(t('mark_all_read'))).toHaveLength(0));
  });
});

describe('the number on Home', () => {
  const count = (n: number) => new Response(null, { status: 200, headers: { 'Content-Range': `*/${n}` } });
  /** What the pull gesture calls: jsdom has no pull. */
  const pull = () => act(async () => { Promise.resolve(refreshing.props!.onRefresh()).catch(() => {}); });

  it('stops the pull and keeps its number when the count fails', async () => {
    answer = (req) => restRowsResponse(req, [READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));
    useNotificationStore.getState().setUnreadCount(3);
    head = () => json({ message: 'upstream unavailable' }, { status: 503 });
    await pull();
    await waitFor(() => expect(refreshing.props!.refreshing).toBe(false));
    expect(useNotificationStore.getState().unreadCount).toBe(3);
  });

  it('is never the one of the account that left', async () => {
    const slow = deferred();
    answer = (req) => restRowsResponse(req, [READ]);
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Aviso leído: Detalle'));
    head = () => slow.promise;
    await pull();
    await act(async () => {
      useNotificationStore.getState().reset();
      useNotificationStore.getState().setUnreadCount(4);
      useAuthStore.getState().setUser(OTHER as never);
    });
    await act(async () => slow.release(count(9)));
    expect(useNotificationStore.getState().unreadCount).toBe(4);
  });

  it.each([
    ['was read again first', 5],
    ['already left it out', 1],
  ])('is the one of the server when a notice is marked after Home %s', async (_label, before) => {
    const slow = deferred();
    mark = () => slow.promise;
    answer = (req) => restRowsResponse(req, [UNREAD, READ]);
    await renderScreen(NotificationsScreen);
    await press(await waitFor(() => getButton('Aviso nuevo: Detalle')));
    useNotificationStore.getState().setUnreadCount(before);
    head = () => count(1);
    await act(async () => slow.release(new Response(null, { status: 204 })));
    await waitFor(() => expect(useNotificationStore.getState().unreadCount).toBe(1));
  });
});

describe('opening a notice', () => {
  beforeEach(() => { answer = (req) => restRowsResponse(req, [UNREAD, READ]); });

  it('does not wait for the server to mark it, and opens once for two taps', async () => {
    const slow = deferred();
    mark = () => slow.promise;
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Aviso nuevo: Detalle'));
    await press(row);
    expect(router.push).toHaveBeenCalledExactlyOnceWith(`/ride/${UNREAD.data.ride_id}`);
    await press(row);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(marks()).toHaveLength(1);

    await act(async () => slow.release(new Response(null, { status: 204 })));
    await waitFor(() => expect(getButton('Aviso nuevo: Detalle').getAttribute('aria-valuetext')).toBe(''));
  });

  it('answers again when the browser could not open the panel', async () => {
    // A staff alert opens the panel in the browser: this screen never loses the focus.
    const alert = { ...READ, id: '4', type: 'system', title: 'Pasajero pide ayuda', data: { event: 'support_help', url: `https://admin.tricigo.com/rides/${READ.data.ride_id}/assist` } };
    answer = (req) => restRowsResponse(req, [UNREAD, alert]);
    const open = vi.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Pasajero pide ayuda: Detalle'));
    await press(row);
    await press(row);
    expect(open).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise((done) => setTimeout(done, 1_050)); });
    await press(getButton('Aviso nuevo: Detalle'));
    expect(router.push).toHaveBeenCalledExactlyOnceWith(`/ride/${UNREAD.data.ride_id}`);
  });

  it('opens another one after coming back', async () => {
    await renderScreen(NotificationsScreen);
    await press(await waitFor(() => getButton('Aviso nuevo: Detalle')));
    await act(async () => refocusScreens());
    await press(await waitFor(() => getButton('Aviso leído: Detalle')));
    expect(vi.mocked(router.push).mock.calls.map(([to]) => to)).toEqual([
      `/ride/${UNREAD.data.ride_id}`,
      `/ride/${READ.data.ride_id}`,
    ]);
  });
});
