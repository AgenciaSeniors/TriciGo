// ============================================================
// /notifications and the count of the header (TG-17).
//
// - A read that failed looked like any other: the page kept «No tienes
//   notificaciones» for an empty «No leídas», and a failure to mark them as
//   read was swallowed.
// - The page never heard a new notification: the header had already joined the
//   channel of the same name, and leaving the page silenced the header.
// - The hours and the dates followed the browser, not Cuba nor the language.
//
// The backend is the fake Supabase over HTTP: notificationService is the real
// one, except the live channel, which would open a websocket.
// ============================================================

import { act, useState, type AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { i18n } from '@tricigo/i18n';
import type { AppNotification } from '@tricigo/types';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/notifications',
}));
vi.mock('next/link', () => ({
  default: ({ onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} onClick={(event) => { event.preventDefault(); onClick?.(event); }} />
  ),
}));
vi.mock('next/image', () => ({ default: () => null }));

import NotificationsPage from '@/app/notifications/page';
import { WebHeader } from '@/app/web-header';
import { notificationHref, notificationIcon } from '@/lib/inboxLink';

const ANA = { id: '11111111-1111-4111-8111-111111111111', email: 'ana@example.com' };
const BETO = { id: '22222222-2222-4222-8222-222222222222', email: 'beto@example.com' };
/** 1:00 of December 20 in Cuba (UTC−4 all this winter). */
const NOW = new Date('2026-12-20T05:00:00Z');

const web = (key: string, options?: Record<string, unknown>) => tr(key, { ns: 'web', ...options });

function row(n: number, more: Partial<AppNotification> = {}): AppNotification {
  return {
    id: `n-${n}`, user_id: ANA.id, type: 'ride', title: `Aviso ${n}`, body: `Texto ${n}`, read: true, data: null,
    created_at: new Date(NOW.getTime() - n * 60_000).toISOString(), ...more,
  } as AppNotification;
}

let backend: FakeSupabase;
let rows: Record<string, AppNotification[]>;
let failReads = false;
let failWrites = false;
let listeners: ((notification: AppNotification) => void)[];
let subscribe: ReturnType<typeof vi.spyOn>;
let unsubscribe: ReturnType<typeof vi.fn>;

const param = (req: FakeRequest, name: string) => new URLSearchParams(req.path.split('?')[1]).get(name);

/** The server gives no more rows than this in one answer, and does not say that it cut it (supabase/config.toml, max_rows). */
const MAX_ROWS = 1000;

/** What PostgREST answers for the inbox: filters, order, range and count. */
function inbox(req: FakeRequest): Response | Promise<Response> {
  const owner = param(req, 'user_id')?.replace('eq.', '');
  if (req.method === 'PATCH') {
    if (failWrites) return json({ code: 'XX000', message: 'write failed' }, { status: 400 });
    const id = param(req, 'id')?.replace('eq.', '');
    for (const list of Object.values(rows)) {
      for (const one of list) if (one.id === id || one.user_id === owner) one.read = true;
    }
    return new Response(null, { status: 204 });
  }
  if (failReads) return json({ code: 'XX000', message: 'read failed' }, { status: 400 });
  let list = rows[owner ?? ''] ?? [];
  if (param(req, 'read') === 'eq.false') list = list.filter((one) => !one.read);
  if (req.method === 'HEAD') {
    return new Response(null, { status: 200, headers: { 'content-range': `*/${list.length}` } });
  }
  list = [...list].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  // Those after one of them: (created_at.lt."X",and(created_at.eq."X",id.lt."Y"))
  const [, at, id] = /^\(created_at\.lt\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.lt\."([^"]+)"\)\)$/.exec(param(req, 'or') ?? '') ?? [];
  if (at) list = list.filter((one) => one.created_at < at || (one.created_at === at && one.id < id!));
  const offset = Number(param(req, 'offset') ?? 0);
  return json(list.slice(offset, offset + Math.min(Number(param(req, 'limit') ?? MAX_ROWS), MAX_ROWS)));
}

const reads = () => backend.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/rest/v1/notifications'));
const titles = () => [...document.querySelectorAll('main ul a')].map((a) => /Aviso \d+/.exec(a.textContent ?? '')?.[0]);
const groups = () => [...document.querySelectorAll('main h2')].map((h) => h.textContent);
const counter = () => document.querySelector('main [role="status"]')?.textContent;

async function open(Page: () => React.ReactNode = NotificationsPage) {
  await renderScreen(Page as () => React.JSX.Element);
  await waitFor(() => expect(document.querySelector('main ul, main [role="alert"], main h2')).not.toBeNull());
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  localStorage.setItem('tricigo-theme', 'light');
  rows = { [ANA.id]: [], [BETO.id]: [] };
  failReads = false;
  failWrites = false;
  listeners = [];
  unsubscribe = vi.fn(() => { listeners = []; });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/notifications', inbox);
  // As the real client: one channel per name, and only what was asked for before joining is heard.
  subscribe = vi.spyOn(notificationService, 'subscribeToNotifications').mockImplementation(((_id: string, tell: (n: AppNotification) => void) => {
    if (listeners.length === 0) listeners = [tell];
    return { unsubscribe };
  }) as never);
  await backend.signIn(ANA);
});

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('es');
});

describe('the inbox', () => {
  it('that could not be read says so, never that it is empty, and reads it again', async () => {
    failReads = true;
    await open();
    await waitFor(() => expect(document.querySelector('main [role="alert"]')?.textContent).toContain(web('notifications.error_loading')));
    expect(screenText()).not.toContain(web('notifications.empty_title'));
    // Nor how many are unread: nobody knows.
    expect(counter()).toBe('');

    failReads = false;
    rows[ANA.id] = [row(1)];
    await press(getButton(tr('retry')));
    await waitFor(() => expect(titles()).toEqual(['Aviso 1']));
  });

  it('says why each filter is empty', async () => {
    await open();
    await waitFor(() => expect(screenText()).toContain(web('notifications.empty_title')));
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_unread_empty_desc')));
    expect(groups()).toEqual([web('account.inbox_unread_empty')]);
    expect(getButton(web('notifications.filter_unread')).getAttribute('aria-pressed')).toBe('true');
  });

  it('brings the older ones with a button, and a failure keeps the ones on the screen', async () => {
    rows[ANA.id] = Array.from({ length: 25 }, (_, i) => row(i + 1));
    await open();
    await waitFor(() => expect(titles()).toHaveLength(20));

    failReads = true;
    await press(getButton(web('account.inbox_more')));
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_more_error')));
    expect(titles()).toHaveLength(20);

    failReads = false;
    await press(getButton(web('account.inbox_more')));
    await waitFor(() => expect(titles()).toHaveLength(25));
    expect(screenText()).not.toContain(web('account.inbox_more_error'));
    expect(queryAllButtons(web('account.inbox_more'))).toHaveLength(0);
    expect(new Set(titles()).size).toBe(25);
  });

  // #2063, R3: the list was asked for whole, and the server gives 1,000 at most.
  it('reaches the oldest one, however many there are, each of them once', async () => {
    // Many at the same instant: the time alone does not order them.
    rows[ANA.id] = Array.from({ length: 1_005 }, (_, i) => row(i + 1, { created_at: new Date(NOW.getTime() - Math.ceil((i + 1) / 90) * 60_000).toISOString() }));
    await open();
    await waitFor(() => expect(titles()).toHaveLength(20));
    const sizes: number[] = [];
    for (let more = queryAllButtons(web('account.inbox_more')); more.length > 0; more = queryAllButtons(web('account.inbox_more'))) {
      const before = titles().length;
      await press(more[0]!);
      await waitFor(() => expect(titles().length).toBeGreaterThan(before));
      sizes.push(titles().length);
    }
    expect(sizes).toEqual([40, 80, 160, 320, 640, 1_005]);
    expect(new Set(titles()).size).toBe(1_005);
    // No answer was long enough for the server to cut it.
    expect(Math.max(...reads().map((r) => Number(param(r, 'limit'))))).toBeLessThanOrEqual(200);
  }, 60_000);

  // #2063, R2: "Ver más" had its own answer, and it came back over the mark.
  it('an older page on its way when they are marked does not bring them back as unread', async () => {
    rows[ANA.id] = Array.from({ length: 45 }, (_, i) => row(i + 1, { read: false }));
    await open();
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(titles()).toHaveLength(20));
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/notifications', (req) => {
      const answer = inbox(req);
      if (req.method !== 'GET' || release) return answer;
      return new Promise<Response>((resolve) => { release = () => resolve(answer); });
    });
    await press(getButton(web('account.inbox_more')));
    await waitFor(() => expect(release).toBeDefined());
    await press(getButton(web('notifications.mark_all_read')));
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_unread_empty_desc')));

    await act(async () => { release!(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(titles()).toEqual([]);
    expect(screenText()).toContain(web('account.inbox_unread_empty_desc'));
  });

  it('says that it could not bring them also when it was another read that failed', async () => {
    rows[ANA.id] = Array.from({ length: 45 }, (_, i) => row(i + 1));
    await open();
    await waitFor(() => expect(titles()).toHaveLength(20));
    const held: (() => void)[] = [];
    backend.onPath('/rest/v1/notifications', (req) => (req.method !== 'GET' ? inbox(req)
      : new Promise<Response>((resolve) => { held.push(() => resolve(json({ code: 'XX000', message: 'read failed' }, { status: 400 }))); })));
    await press(getButton(web('account.inbox_more')));
    await waitFor(() => expect(held).toHaveLength(1));
    // The person looks at the tab again: this read takes the place of the first one.
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(held).toHaveLength(2));
    await act(async () => { held.forEach((answer) => answer()); });
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_more_error')));
    expect(titles()).toHaveLength(20);

    // What was asked for comes with the next read that works, whichever it is.
    backend.onPath('/rest/v1/notifications', inbox);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(titles()).toHaveLength(40));
    expect(screenText()).not.toContain(web('account.inbox_more_error'));
  });

  it('one that arrives while the older ones are read does not lose them', async () => {
    rows[ANA.id] = Array.from({ length: 45 }, (_, i) => row(i + 2));
    await open();
    await waitFor(() => expect(titles()).toHaveLength(20));
    let release: (() => void) | undefined;
    backend.onPath('/rest/v1/notifications', (req) => {
      const answer = inbox(req);
      if (req.method !== 'GET' || release) return answer;
      return new Promise<Response>((resolve) => { release = () => resolve(answer); });
    });
    await press(getButton(web('account.inbox_more')));
    await waitFor(() => expect(release).toBeDefined());
    const one = row(1, { read: false });
    await act(async () => { rows[ANA.id] = [one, ...rows[ANA.id]!]; listeners.forEach((tell) => tell(one)); });
    await waitFor(() => expect(titles()).toHaveLength(40));
    expect(titles()[0]).toBe('Aviso 1');
    await act(async () => { release!(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(titles()[0]).toBe('Aviso 1');
    expect(titles()).toHaveLength(40);
  });

  it('with exactly one page has nothing older to offer', async () => {
    rows[ANA.id] = Array.from({ length: 20 }, (_, i) => row(i + 1));
    await open();
    await waitFor(() => expect(titles()).toHaveLength(20));
    expect(queryAllButtons(web('account.inbox_more'))).toHaveLength(0);
  });

  it('after marking them all, the other filter still opens', async () => {
    rows[ANA.id] = [row(1, { read: false }), row(2)];
    await open();
    await press(await waitFor(() => getButton(web('notifications.mark_all_read'))));
    await waitFor(() => expect(counter()).toBe(web('account.inbox_none_unread')));
    // The list that opens now is read after the mark: it is not told again, which left it loading for ever.
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_unread_empty_desc')));
    await press(getButton(web('notifications.filter_all')));
    await waitFor(() => expect(titles()).toEqual(['Aviso 1', 'Aviso 2']));
  });

  it('keeps the older ones open when it is read again', async () => {
    rows[ANA.id] = Array.from({ length: 45 }, (_, i) => row(i + 1));
    await open();
    await waitFor(() => expect(titles()).toHaveLength(20));
    await press(getButton(web('account.inbox_more')));
    await waitFor(() => expect(titles()).toHaveLength(40));
    const before = reads().length;
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(reads().length).toBeGreaterThan(before));
    await waitFor(() => expect(titles()).toHaveLength(40));
  });

  it('marks all of them, here and in the header', async () => {
    rows[ANA.id] = [row(1, { read: false }), row(2, { read: false }), row(3)];
    await open(() => <><WebHeader /><NotificationsPage /></>);
    await waitFor(() => expect(counter()).toBe(web('account.inbox_unread', { count: 2 })));
    await waitFor(() => expect(document.querySelector('.nav-desktop a[href="/notifications"]')?.textContent).toContain('2'));
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(titles()).toEqual(['Aviso 1', 'Aviso 2']));

    await press(getButton(web('notifications.mark_all_read')));
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_unread_empty_desc')));
    await waitFor(() => expect(counter()).toBe(web('account.inbox_none_unread')));
    expect(document.querySelector('.nav-desktop a[href="/notifications"]')?.textContent).toBe(web('nav.notifications'));
    expect(queryAllButtons(web('notifications.mark_all_read'))).toHaveLength(0);
  });

  // Review of #2063: the answer of the mark arrived after the new one, and hid it as read.
  it('one that arrives after the server marked them all stays unread', async () => {
    rows[ANA.id] = [row(2, { read: false })];
    let answer: (() => void) | undefined;
    backend.onPath('/rest/v1/notifications', (req) => {
      const done = inbox(req);
      return req.method === 'PATCH' ? new Promise<Response>((resolve) => { answer = () => resolve(done as Response); }) : done;
    });
    await open();
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(titles()).toEqual(['Aviso 2']));
    await press(getButton(web('notifications.mark_all_read')));
    await waitFor(() => expect(answer).toBeDefined());
    rows[ANA.id]!.push(row(1, { read: false }));
    await act(async () => { listeners.forEach((tell) => tell(rows[ANA.id]![1]!)); });
    await act(async () => { answer!(); });
    await waitFor(() => expect(titles()).toEqual(['Aviso 1']));
  });

  // Cross-review of #2063 (r3, B2): it said "1 sin leer" and "No tienes notificaciones sin leer" at once.
  describe.each([['unread', ['Aviso 1']], ['all', ['Aviso 1', 'Aviso 2']]] as const)('when the list cannot be read again after marking them all (%s)', (filter, left) => {
    let answer: (() => void) | undefined;
    const theNewOne = () => row(1, { read: false });

    /** Marks them all; the answer waits, and what comes after it cannot be read. */
    async function mark(arrives: () => Promise<void>) {
      answer = undefined;
      rows[ANA.id] = [row(2, { read: false })];
      backend.onPath('/rest/v1/notifications', (req) => {
        const done = inbox(req);
        return req.method === 'PATCH' ? new Promise<Response>((resolve) => { answer = () => resolve(done as Response); }) : done;
      });
      await open();
      await press(getButton(web(`notifications.filter_${filter}`)));
      await waitFor(() => expect(titles()).toEqual(['Aviso 2']));
      await press(getButton(web('notifications.mark_all_read')));
      await waitFor(() => expect(answer).toBeDefined());
      await arrives();
      // The list cannot be read; the count, which is another read, can.
      backend.onPath('/rest/v1/notifications', (req) => (req.method === 'GET' ? json({ code: 'XX000', message: 'read failed' }, { status: 400 }) : inbox(req)));
      await act(async () => { answer!(); });
    }
    const unreadOnes = () => [...document.querySelectorAll('main ul a')].filter((a) => a.textContent?.includes(web('account.inbox_unread_mark'))).map((a) => /Aviso \d+/.exec(a.textContent!)![0]);

    it('one that had arrived stays, unread, and the page says that it could not refresh', async () => {
      await mark(async () => {
        rows[ANA.id]!.push(theNewOne());
        await act(async () => { listeners.forEach((tell) => tell(theNewOne())); });
        await waitFor(() => expect(titles()).toEqual(left));
      });
      await waitFor(() => expect(counter()).toBe(web('account.inbox_unread', { count: 1 })));
      expect(titles()).toEqual(left);
      expect(unreadOnes()).toEqual(['Aviso 1']);
      await waitFor(() => expect(document.querySelector('main [role="alert"]')?.textContent).toContain(web('account.inbox_refresh_error')));

      backend.onPath('/rest/v1/notifications', inbox);
      await press(getButton(tr('common:retry')));
      await waitFor(() => expect(document.querySelector('main [role="alert"]')).toBeNull());
      expect(titles()).toEqual(left);
    });

    it('one that the list never got: it does not say that there is none', async () => {
      await mark(async () => { rows[ANA.id]!.push(theNewOne()); });
      await waitFor(() => expect(counter()).toBe(web('account.inbox_unread', { count: 1 })));
      expect(screenText()).not.toContain(web('account.inbox_unread_empty'));
      await waitFor(() => expect(document.querySelector('main [role="alert"]')).not.toBeNull());
      backend.onPath('/rest/v1/notifications', inbox);
      await press(getButton(tr('common:retry')));
      await waitFor(() => expect(titles()).toEqual(left));
    });
  });

  it('those marked are read also in the filter opened while they were being marked', async () => {
    rows[ANA.id] = [row(2, { read: false })];
    let answer: (() => void) | undefined;
    // The server answers the list before it marks them, and nothing after that.
    backend.onPath('/rest/v1/notifications', (req) => (req.method === 'PATCH'
      ? new Promise<Response>((resolve) => { answer = () => resolve(inbox(req) as Response); })
      : inbox(req)));
    await open();
    await press(await waitFor(() => getButton(web('notifications.mark_all_read'))));
    await waitFor(() => expect(answer).toBeDefined());
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(titles()).toEqual(['Aviso 2']));
    backend.onPath('/rest/v1/notifications', (req) => (req.method === 'GET' ? json({ code: 'XX000', message: 'read failed' }, { status: 400 }) : inbox(req)));
    await act(async () => { answer!(); });
    await waitFor(() => expect(counter()).toBe(web('account.inbox_none_unread')));
    expect(titles()).toEqual([]);
  });

  it('with none left to read, one that arrives and cannot be read is not "you have none"', async () => {
    rows[ANA.id] = [row(2)];
    await open();
    await press(getButton(web('notifications.filter_unread')));
    await waitFor(() => expect(screenText()).toContain(web('account.inbox_unread_empty')));
    backend.onPath('/rest/v1/notifications', (req) => (req.method === 'GET' ? json({ code: 'XX000', message: 'read failed' }, { status: 400 }) : inbox(req)));
    rows[ANA.id]!.push(row(1, { read: false }));
    await act(async () => { listeners.forEach((tell) => tell(rows[ANA.id]![1]!)); });
    await waitFor(() => expect(document.querySelector('main [role="alert"]')?.textContent).toContain(web('notifications.error_loading')));
    expect(screenText()).not.toContain(web('account.inbox_unread_empty'));
  });

  it('says that it could not mark them, and they stay unread', async () => {
    rows[ANA.id] = [row(1, { read: false })];
    failWrites = true;
    await open();
    await waitFor(() => getButton(web('notifications.mark_all_read')));
    await press(getButton(web('notifications.mark_all_read')));
    await waitFor(() => expect(document.querySelector('main [role="alert"]')?.textContent).toBe(web('account.inbox_mark_error')));
    expect(counter()).toBe(web('account.inbox_unread', { count: 1 }));
    expect(document.querySelector('main ul a')?.textContent).toContain(web('account.inbox_unread_mark'));
  });

  it('marks the one that is opened, and says in words which ones are new', async () => {
    rows[ANA.id] = [row(1, { read: false }), row(2)];
    await open();
    await waitFor(() => expect(titles()).toHaveLength(2));
    const [first, second] = [...document.querySelectorAll<HTMLElement>('main ul a')];
    expect(first!.textContent).toMatch(/^Sin leer\. Aviso 1/);
    expect(second!.textContent).toMatch(/^Aviso 2/);
    await press(second!);
    expect(backend.requests.filter((r) => r.method === 'PATCH')).toHaveLength(0);
    await press(first!);
    await waitFor(() => expect(rows[ANA.id]![0]!.read).toBe(true));
    await waitFor(() => expect(counter()).toBe(web('account.inbox_none_unread')));
  });

  it('groups by the day in Cuba, in the language in use', async () => {
    rows[ANA.id] = [
      row(1, { created_at: '2026-12-20T04:20:00Z' }), // 0:20 today
      row(2, { created_at: '2026-12-20T03:50:00Z' }), // 23:50 yesterday
      row(3, { created_at: '2026-12-17T22:05:00Z' }), // 18:05 on Thursday
    ];
    await open();
    await waitFor(() => expect(groups()).toEqual([web('notifications.date_today'), web('notifications.date_yesterday'), 'jueves, 17 de diciembre']));
    expect(screenText()).toContain(web('notifications.time_mins_ago', { count: 40 }));
    expect(document.querySelector('time[datetime="2026-12-20T03:50:00Z"]')?.textContent).toMatch(/^(11|23):50/);

    await act(async () => { await i18n.changeLanguage('en'); });
    await waitFor(() => expect(groups()).toEqual(['Today', 'Yesterday', 'Thursday, December 17']));
    expect(document.querySelector('time[datetime="2026-12-17T22:05:00Z"]')?.textContent).toMatch(/^6:05\sPM$/);
  });
});

describe('a new notification', () => {
  const arrives = (one: AppNotification) => act(async () => {
    rows[ANA.id] = [one, ...rows[ANA.id]!];
    listeners.forEach((tell) => tell(one));
  });

  it('shows on the page and in the header, which share one channel', async () => {
    rows[ANA.id] = [row(5)];
    let leave: () => void = () => undefined;
    await open(() => {
      const [here, setHere] = useState(true);
      leave = () => setHere(false);
      return <><WebHeader />{here && <NotificationsPage />}</>;
    });
    await waitFor(() => expect(titles()).toEqual(['Aviso 5']));
    expect(subscribe).toHaveBeenCalledTimes(1);

    await arrives(row(1, { read: false }));
    await waitFor(() => expect(titles()).toEqual(['Aviso 1', 'Aviso 5']));
    const bell = () => document.querySelector('.nav-desktop a[href="/notifications"]')?.textContent;
    await waitFor(() => expect(bell()).toContain('1'));

    // Leaving the page does not silence the header.
    await act(async () => { leave(); });
    expect(unsubscribe).not.toHaveBeenCalled();
    await arrives(row(0, { id: 'n-0', read: false }));
    await waitFor(() => expect(bell()).toContain('2'));
  });
});

describe('another account in the same tab', () => {
  it('shows nothing of the first one, also when its answer is late', async () => {
    rows[ANA.id] = [row(1, { read: false })];
    rows[BETO.id] = [row(7, { user_id: BETO.id })];
    let release: () => void = () => undefined;
    backend.onPath('/rest/v1/notifications', (req) => {
      const answer = inbox(req);
      if (!req.path.includes(ANA.id) || req.method !== 'GET') return answer;
      return new Promise<Response>((resolve) => { release = () => resolve(answer); });
    });
    await renderScreen(NotificationsPage);
    await waitFor(() => expect(reads().some((r) => r.path.includes(ANA.id))).toBe(true));
    await act(async () => { await backend.signIn(BETO); });
    await waitFor(() => expect(titles()).toEqual(['Aviso 7']));
    await act(async () => { release(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(titles()).toEqual(['Aviso 7']);
    expect(counter()).toBe(web('account.inbox_none_unread'));
  });
});

describe('where a notification opens', () => {
  const ticket = '33333333-3333-4333-8333-333333333333';
  it.each([
    ['ride', { ride_id: 'r-1' }, '/track/r-1', 'car'],
    ['chat', { ride_id: 'r-1' }, '/chat/r-1', 'chat'],
    ['system', { type: 'support_ticket', ticket_id: ticket }, `/support/${ticket}`, 'ticket'],
    ['system', { type: 'business_invitation' }, '/profile/corporate', 'building'],
    ['system', { type: 'fleet_update' }, '/profile/fleet', 'people'],
    // Somebody opened a dispute over the person's ride (00865). A driver answers in his app.
    ['dispute_update', { event: 'dispute_opened', dispute_id: ticket, ride_id: ticket, respondent: 'rider' }, `/rides/${ticket}`, 'warning'],
    ['dispute_update', { event: 'dispute_opened', dispute_id: ticket, ride_id: ticket, respondent: 'driver' }, '/', 'warning'],
    ['wallet_recharge', null, '/wallet', 'wallet'],
    ['wallet_credit', { transfer_id: 't 1' }, '/wallet?gift=t%201', 'gift'],
    ['blog', { ride_id: 7 }, '/blog', 'document'],
    ['promo', {}, '/book', 'tag'],
    ['announcement', null, '/book', 'megaphone'],
    ['lost_item', null, '/', 'search'],
    ['something_new', null, '/', 'bell'],
  ])('%s with %j → %s', (type, data, href, icon) => {
    const one = { ...row(1), type, data } as unknown as AppNotification;
    expect(notificationHref(one)).toBe(href);
    expect(notificationIcon(one)).toBe(icon);
  });
});
