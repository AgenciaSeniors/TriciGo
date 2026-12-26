// ============================================================
// Web ride history (/rides): paging and disputed rides.
//
// The pages go by offset. A ride that ends between two "Cargar más viajes"
// shifts the next page down by one, so it starts with a ride already on
// screen, and the list showed it twice. A ride also left the history as soon
// as the rider opened a dispute.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/rides',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import RidesPage from '@/app/rides/page';

/** Ride number n, newest first. */
function ride(n: number, fields: Record<string, unknown> = {}) {
  return {
    id: `ride-${n}`, customer_id: RIDER_ID, status: 'completed', service_type: 'triciclo_basico', ride_mode: 'passenger',
    payment_method: 'cash', pickup_address: `Recogida ${n}.`, dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2000, final_fare_cup: 2000, final_fare_trc: 2000, discount_amount_cup: 0, tip_amount: 0,
    estimated_distance_m: 2600, created_at: new Date(Date.UTC(2026, 10, 30, 12) - n * 3_600_000).toISOString(),
    is_scheduled: false, scheduled_at: null, ...fields,
  };
}

let backend: FakeSupabase;
/** The history as the server has it; a test can add a ride on top between two pages. */
let history: ReturnType<typeof ride>[];
/** Holds an answer back, or fails it, until the test says so. */
let hold: (req: FakeRequest) => Promise<'down' | void> | undefined;
/** The rides booked for later, or `null` while that read fails. */
let upcoming: ReturnType<typeof ride>[] | null;

const query = (req: FakeRequest) => new URL(req.path, 'http://x').searchParams;
const isHistory = (req: FakeRequest) => req.path.startsWith('/rest/v1/rides') && (query(req).get('status') ?? '').startsWith('in.');

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // Answers like PostgREST: the statuses asked for, then offset and limit.
  hold = () => undefined;
  upcoming = [];
  backend.onPath('/rest/v1/rides', async (req) => {
    if (!isHistory(req)) return upcoming ? restRowsResponse(req, upcoming) : json({ message: 'down' }, { status: 503 });
    const q = query(req);
    const statuses = q.get('status')!.slice('in.('.length, -1).split(',');
    const from = Number(q.get('offset') ?? 0);
    const rows = history.filter((r) => statuses.includes(r.status as string)).slice(from, from + Number(q.get('limit')));
    if ((await hold(req)) === 'down') return json({ message: 'down' }, { status: 503 });
    return restRowsResponse(req, rows);
  });
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

const times = (text: string) => screenText().split(text).length - 1;
const LOAD_MORE = tr('rides.load_more', { ns: 'web' });
const shown = () => [...document.querySelectorAll('.track-route-addresses dd')].map((e) => /^Recogida (\d+)\.$/.exec(e.textContent ?? '')?.[1]).filter(Boolean).map(Number);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
const offsetOf = (req: FakeRequest) => Number(query(req).get('offset') ?? 0);
const focusTab = () => act(async () => { window.dispatchEvent(new Event('focus')); });

describe('web /rides', () => {
  it('shows one loading status during a delayed read, clears it on failure and recovers on retry', async () => {
    history = [ride(1)];
    let finish: (result?: 'down') => void;
    const pending = new Promise<'down' | void>((resolve) => { finish = resolve; });
    hold = () => pending;
    const { container } = await renderScreen(RidesPage);
    const statuses = () => container.querySelectorAll('[role="status"]');
    await waitFor(() => expect(backend.requests.some(isHistory)).toBe(true));
    expect(statuses()).toHaveLength(1);
    expect(statuses()[0].textContent).toBe(tr('loading'));

    await act(async () => { finish('down'); });
    const retry = await waitFor(() => getButton(tr('rides.retry', { ns: 'web' })));
    expect(statuses()).toHaveLength(0);

    hold = () => undefined;
    await press(retry);
    await waitFor(() => expect(shown()).toEqual([1]));
    expect(statuses()).toHaveLength(0);
  });

  // TG-84: /book sends here with the hour when the ride of a first try, whose answer was lost, is the one that stays.
  describe('sent here with a ride that was already booked', () => {
    beforeEach(() => { history = []; });
    afterEach(() => { window.history.replaceState(null, '', '/'); });
    const notice = () => document.querySelector('.rides-kept');

    it('says that it is the one of the first try, with its hour, and only once', async () => {
      window.history.replaceState(null, '', '/rides?kept=2026-12-28T15%3A30%3A00.000Z');
      await renderScreen(RidesPage);
      await waitFor(() => expect(notice()).not.toBeNull());
      expect(notice()!.getAttribute('role')).toBe('status');
      expect(notice()!.textContent).toContain('Ya estaba programado desde tu primer intento, con el descuento de ese momento');
      expect(notice()!.textContent).toMatch(/28.*11:30/);
      expect(window.location.search).toBe('');
    });

    it.each(['/rides', '/rides?kept=x'])('says nothing at %s', async (url) => {
      window.history.replaceState(null, '', url);
      await renderScreen(RidesPage);
      await waitFor(() => expect(backend.requests.some(isHistory)).toBe(true));
      await flush();
      expect(notice()).toBeNull();
    });
  });

  it('shows nothing of the first account to the one that signs in after it', async () => {
    history = [ride(1), ride(2)];
    await renderScreen(RidesPage);
    await waitFor(() => expect(shown()).toEqual([1, 2]));
    // The first read of the second account is slow.
    hold = () => new Promise(() => undefined);
    await act(async () => { await backend.signIn({ id: '99999999-1111-4111-8111-111111111111' }); });
    await flush();
    expect(shown()).toEqual([]);
  });

  it('does not repeat a ride when another one ended between two pages', async () => {
    history = Array.from({ length: 50 }, (_, n) => ride(n));
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Recogida 0.'));
    const pageSize = Number(query(backend.requests.find(isHistory)!).get('limit'));

    history = [ride(-1), ...history];
    await press(getButton(LOAD_MORE));
    await waitFor(() => expect(screenText()).toContain(`Recogida ${pageSize}.`));

    expect(times(`Recogida ${pageSize - 1}.`)).toBe(1);
    // The page came back full, so there may be more.
    expect(queryAllButtons(LOAD_MORE)).toHaveLength(1);
  });

  it('keeps a disputed ride, as "En disputa" and with what it cost', async () => {
    history = [ride(0, { status: 'disputed' })];
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Recogida 0.'));

    const badges = [...document.querySelectorAll('.ride-status-badge')];
    expect(badges.map((b) => b.textContent)).toEqual([tr('rides.status_disputed', { ns: 'web' })]);
    expect(badges[0]!.className).not.toContain('canceled');
    expect(screenText()).toContain('2,000 CUP');
  });

  it('offers the bicycle in the service filter and asks for bicycle deliveries (TG-286)', async () => {
    history = [ride(0, { service_type: 'bicicleta_envio', ride_mode: 'cargo' })];
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Recogida 0.'));

    await press(getButton(tr('rides.filters_more', { ns: 'web' })));
    const label = [...document.querySelectorAll('label')]
      .find((l) => l.textContent?.startsWith(tr('rides.filter_service', { ns: 'web' })))!;
    const select = label.querySelector('select')!;
    const bicycle = [...select.options].find((o) => o.value === 'bicicleta_envio');
    expect(bicycle?.textContent).toBe(tr('rides.service_bicicleta_envio', { ns: 'web' }));

    const before = backend.requests.filter(isHistory).length;
    await selectOption(select, 'bicicleta_envio');
    await waitFor(() => expect(backend.requests.filter(isHistory).length).toBeGreaterThan(before));
    const q = query(backend.requests.filter(isHistory).at(-1)!);
    expect(q.get('service_type')).toBe('eq.bicicleta_envio');
    // A bicycle ride is always a delivery (ride_mode cargo): the passenger filter would hide it.
    expect(q.has('ride_mode')).toBe(false);
  });

  describe('with a page pending', () => {
    let size: number;
    let land: (how?: 'down') => void;

    /** Two pages on screen and the third asked for, not answered yet. */
    async function askForTheThirdPage() {
      history = Array.from({ length: 90 }, (_, n) => ride(n));
      await renderScreen(RidesPage);
      await waitFor(() => expect(shown().length).toBeGreaterThan(0));
      size = shown().length;
      await press(getButton(LOAD_MORE));
      await waitFor(() => expect(shown()).toEqual(upTo(size * 2)));
      hold = (req) => (offsetOf(req) === size * 2 ? new Promise((resolve) => { land = resolve; }) : undefined);
      await press(getButton(LOAD_MORE));
      await flush();
    }

    it('a refresh that cuts the list back does not leave a gap when the page lands', async () => {
      await askForTheThirdPage();
      await focusTab();
      await waitFor(() => expect(shown()).toEqual(upTo(size)));
      land();
      await flush();
      expect(shown()).toEqual(upTo(size));

      hold = () => undefined;
      await press(getButton(LOAD_MORE));
      await waitFor(() => expect(shown()).toEqual(upTo(size * 2)));
    });

    it('a refresh that fails does not skip it', async () => {
      await askForTheThirdPage();
      const pending = hold;
      hold = (req) => (offsetOf(req) === 0 ? Promise.resolve('down' as const) : pending(req));
      await focusTab();
      await flush();
      for (const button of queryAllButtons(LOAD_MORE)) await press(button);
      land();
      await flush();
      expect(backend.requests.filter(isHistory).map(offsetOf)).not.toContain(size * 3);

      hold = () => undefined;
      await focusTab();
      await waitFor(() => expect(shown()).toEqual(upTo(size)));
    });

    it('a page of the filter before does not land in the new one', async () => {
      await askForTheThirdPage();
      history = [...history, ride(95, { status: 'canceled' })];
      await press(getButton(tr('rides.tab_canceled', { ns: 'web' })));
      await waitFor(() => expect(shown()).toEqual([95]));
      land();
      await flush();
      expect(shown()).toEqual([95]);
    });
  });

  it('keeps the list on screen while it reads it again, and after that read fails', async () => {
    history = upTo(3).map((n) => ride(n));
    upcoming = [ride(200, { status: 'searching', is_scheduled: true, scheduled_at: '2030-01-15T13:30:00Z', pickup_address: 'Terminal 3.' })];
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Terminal 3.'));
    let answer!: (how?: 'down') => void;
    hold = () => new Promise((resolve) => { answer = resolve; });
    await focusTab();
    await flush();
    // It used to empty the list behind a skeleton each time the person came back to the tab.
    expect(shown()).toEqual(upTo(3));
    upcoming = null;
    answer('down');
    await flush();
    expect(shown()).toEqual(upTo(3));
    expect(screenText()).not.toContain(tr('rides.error_loading', { ns: 'web' }));

    // The history answers again and the read of the scheduled rides does not: they stay.
    hold = () => undefined;
    await focusTab();
    await flush();
    expect(screenText()).toContain('Terminal 3.');
  });

  it('says that the next page did not load, and tries again', async () => {
    history = upTo(50).map((n) => ride(n));
    await renderScreen(RidesPage);
    await waitFor(() => expect(shown().length).toBeGreaterThan(0));
    const size = shown().length;
    hold = () => Promise.resolve('down' as const);
    await press(getButton(LOAD_MORE));
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(tr('rides.error_more', { ns: 'web' })));
    expect(shown()).toEqual(upTo(size));
    hold = () => undefined;
    await press(getButton(tr('rides.retry', { ns: 'web' })));
    await waitFor(() => expect(shown()).toEqual(upTo(size * 2)));
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('is a list of links that say the service, for whom, the state and the price', async () => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ key: 'guest_rides_enabled', value: true }]));
    history = [ride(0, { requester_rides_along: false })];
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain(tr('guest_ride.guest_ride', { ns: 'web' })));
    const card = document.querySelector<HTMLAnchorElement>('a[href="/rides/ride-0"]')!;
    for (const text of [tr('rides.service_triciclo_basico', { ns: 'web' }), tr('guest_ride.guest_ride', { ns: 'web' }), tr('rides.status_completed', { ns: 'web' }), '2,000 CUP', 'Recogida 0.']) {
      expect(card.textContent).toContain(text);
    }
  });

  it.each([
    // Cuba was on winter time (UTC-5) in January 2026 and stays on summer time (UTC-4) from November 2026.
    ['2026-01-10', '2026-01-10T05:00:00.000Z', '2026-01-11T04:59:59.999Z'],
    ['2026-12-10', '2026-12-10T04:00:00.000Z', '2026-12-11T03:59:59.999Z'],
  ])('filters %s as a whole day of Cuba', async (day, from, to) => {
    history = [ride(0)];
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Recogida 0.'));
    await press(getButton(tr('rides.filters_more', { ns: 'web' })));
    const [first, last] = [...document.querySelectorAll<HTMLInputElement>('input[type="date"]')];
    await typeInto(first!, day);
    await typeInto(last!, day);
    await flush();
    const asked = query(backend.requests.filter(isHistory).at(-1)!).getAll('created_at');
    expect(asked).toEqual([`gte.${from}`, `lte.${to}`]);
  });

  it('offers to clear the filters when they leave nothing', async () => {
    history = [ride(0)];
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain('Recogida 0.'));
    history = [];
    await press(getButton(tr('rides.filters_more', { ns: 'web' })));
    await selectOption(document.querySelector('select')!, 'auto_standard');
    await waitFor(() => expect(screenText()).toContain(tr('rides.empty_filtered_title', { ns: 'web' })));
    history = [ride(0)];
    await press(queryAllButtons(tr('rides.filter_clear', { ns: 'web' })).at(-1)!);
    await waitFor(() => expect(screenText()).toContain('Recogida 0.'));
  });
});
