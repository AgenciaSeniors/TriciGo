// The tip on /track/[id] and /rides/[id], the whole page: what the wallet pays, what the page says and the
// total it ends with, against a server before 00818, which charges every call, and one with it (TG-18).
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import { RIDE_ID, serveRide, type TrackServer } from './trackServer';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';
import RideDetailPage from '@/app/rides/[id]/page';

const web = (key: string) => tr(key, { ns: 'web' });
const rider = (key: string, options = {}) => tr(key, { ns: 'rider', ...options });
const chips = () => queryAllButtons(/^\d+%/);
const lost = (): never => { throw new TypeError('Failed to fetch'); };

let server: TrackServer;
let oneEach: boolean;
let charged: number[];
/** What happens to the next call: by default the server does it and answers. */
let next: ((charge: () => Response) => Response) | undefined;
const sent = () => server.posts('/rest/v1/rpc/add_tip').length;

function add(amount: number): Response {
  if (oneEach && charged.length) {
    return charged[0] === amount ? json('tip') : json({
      code: 'P0001', message: `Este viaje ya tiene tu propina de ${charged[0]} TriciCoin. No te cobramos otra.`, details: 'tip_already_sent', hint: String(charged[0]),
    }, { status: 400 });
  }
  charged.push(amount);
  server.ride = { ...server.ride, tip_amount: charged.reduce((sum, one) => sum + one, 0) };
  return json('tip');
}

beforeEach(async () => {
  localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  charged = [];
  oneEach = true;
  next = undefined;
  server = await serveRide({
    status: 'completed', payment_method: 'tricicoin', driver_id: null, completed_at: new Date().toISOString(),
    estimated_fare_cup: 1000, estimated_fare_trc: 1000, final_fare_cup: 1000, final_fare_trc: 1000, tip_amount: 0,
  });
  server.backend.onPath('/rest/v1/rpc/one_tip_per_ride', () => (oneEach ? json(true) : json({ code: 'PGRST202', message: 'no function' }, { status: 404 })));
  server.backend.onPath('/rest/v1/rpc/add_tip', (req) => {
    const charge = () => add((req.body as { p_amount: number }).p_amount);
    const how = next;
    next = undefined;
    return how ? how(charge) : charge();
  });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe.each([
  ['/track/[id]', TrackRidePage, 'before 00818', false],
  ['/track/[id]', TrackRidePage, 'with 00818', true],
  ['/rides/[id]', RideDetailPage, 'before 00818', false],
  ['/rides/[id]', RideDetailPage, 'with 00818', true],
] as const)('%s, %s', (_path, Page, _when, applied) => {
  beforeEach(async () => {
    oneEach = applied;
    await renderScreen(Page as () => ReactNode);
    await waitFor(() => expect(chips()).toHaveLength(3));
    expect(screenText()).not.toContain(formatCUP(1100));
  });
  /** The page ends with what the wallet paid, and offers no other tip. */
  const endsWith = async (amounts: number[]) => {
    expect(charged).toEqual(amounts);
    const paid = 1000 + amounts.reduce((sum, one) => sum + one, 0);
    await waitFor(() => expect(screenText()).toContain(formatCUP(paid)), 8000);
    expect(chips()).toHaveLength(0);
  };

  it('two taps in the same frame are one call and one tip', async () => {
    const [chip] = chips();
    await act(async () => { chip!.click(); chip!.click(); });
    await waitFor(() => expect(screenText()).toContain(web('ride.thanks_tip')));
    expect(sent()).toBe(1);
    await endsWith([100]);
  });

  it('charged and with its answer lost, it is said to have gone out', async () => {
    next = (charge) => { charge(); return lost(); };
    await press(chips()[0]!);
    await waitFor(() => expect(screenText()).toContain(web('ride.thanks_tip')));
    expect(sent()).toBe(1);
    await endsWith([100]);
  });

  it('lost while it is still on its way, it is charged once', async () => {
    let land: () => unknown = () => undefined;
    next = (charge) => { land = charge; return lost(); };
    await press(chips()[0]!);
    if (applied) {
      await waitFor(() => expect(screenText()).toContain(rider('ride.tip_again')));
      await press(chips()[0]!);
      await waitFor(() => expect(screenText()).toContain(web('ride.thanks_tip')));
      land();
      expect(sent()).toBe(2);
    } else {
      await waitFor(() => expect(screenText()).toContain(web('ride.tip_unknown')));
      expect(chips()).toHaveLength(0);
      land();
      await press(getButton(web('ride.tip_check')));
      await waitFor(() => expect(screenText()).toContain(web('ride.thanks_tip')));
      expect(sent()).toBe(1);
    }
    await endsWith([100]);
  });

  // Review of #2090, tip-once-v4 R1: the three options stayed there and the receipt kept the old total.
  it('the ride already had one: it closes, says how much and brings the total', async () => {
    add(250);
    await press(chips()[0]!);
    await waitFor(() => expect(screenText()).toContain(rider('ride.tip_already_sent_detail', { amount: '250 TriciCoin' })));
    expect(screenText()).toContain(rider('ride.tip_already_sent'));
    expect(chips()).toHaveLength(0);
    await endsWith([250]);
  });
});

let online: boolean;
beforeEach(() => { online = true; });
/** The ride can be read only while the connection is there. */
const readsWhile = (up: () => boolean) => server.backend.onPath('/rest/v1/rides', (req) => {
  if (!up()) return lost();
  return (req.headers['accept'] ?? '').includes('object') ? json(server.ride) : json([server.ride]);
});

describe.each([
  ['/track/[id]', TrackRidePage],
  ['/rides/[id]', RideDetailPage],
] as const)('%s, without connection after the tip', (_path, Page) => {
  const start = async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await renderScreen(Page as unknown as () => ReactNode);
    await waitFor(() => expect(chips()).toHaveLength(3));
    readsWhile(() => online);
  };
  const back = async () => { online = true; await act(async () => { vi.advanceTimersByTime(15_000); }); };
  const total = () => waitFor(() => expect(screenText()).toContain(formatCUP(1100)), 4000);

  it.each([['before 00818', false], ['with 00818', true]])('charged and its answer lost, %s: it says no more than it knows, and brings the total when it is back', async (_when, applied) => {
    oneEach = applied;
    await start();
    next = (charge) => { charge(); online = false; return lost(); };
    await press(chips()[0]!);
    await waitFor(() => expect(screenText()).toContain(applied ? rider('ride.tip_again') : web('ride.tip_unknown')));
    if (!applied) {
      await press(getButton(web('ride.tip_check')));
      await waitFor(() => expect(screenText()).toContain(tr('errors.network')));
      expect(screenText()).not.toContain(web('ride.tip_not_yet'));
    }
    expect(document.querySelector('a[href="/wallet"]')).toBeTruthy();
    await back();
    await waitFor(() => expect(screenText()).toContain(web('ride.thanks_tip')));
    await total();
    expect(sent()).toBe(1);
  });

  it('charged, and the page cannot read its total: it reads it when it is back', async () => {
    await start();
    next = (charge) => { const answer = charge(); online = false; return answer; };
    await press(chips()[0]!);
    await waitFor(() => expect(screenText()).toContain(web('ride.thanks_tip')));
    // The first read, a moment after the thank you, fails.
    await act(async () => { await new Promise((done) => { setTimeout(done, 1400); }); });
    expect(screenText()).not.toContain(formatCUP(1100));
    await back();
    await total();
  });
});

it('the server says that the ride has one and the page cannot read it: the answer is enough', async () => {
  await renderScreen(TrackRidePage as unknown as () => ReactNode);
  await waitFor(() => expect(chips()).toHaveLength(3));
  readsWhile(() => online);
  next = (charge) => { add(250); online = false; return charge(); };
  await press(chips()[0]!);
  await waitFor(() => expect(screenText()).toContain(rider('ride.tip_already_sent_detail', { amount: '250 TriciCoin' })));
  expect(chips()).toHaveLength(0);
  await flush();
  expect(localStorage.getItem(`tricigo_tip:${RIDE_ID}`)).toBe('done');
});
