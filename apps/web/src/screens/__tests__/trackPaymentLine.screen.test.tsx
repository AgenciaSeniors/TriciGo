// ============================================================
// Web /track/[id]: what the rider pays and how (TG-109), as the rider app
// says it. The page showed only "Tarifa estimada" with the amount: no payment
// method, and nothing at the destination about what to hand over in cash.
//
// The real page against the fake backend; the texts are the app's
// (`rider:ride_payment.*`), from the same rule in @tricigo/utils.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is a canvas the test cannot see; every dynamic() import is a stub.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';

function ride(extra: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: '44444444-4444-4444-8444-444444444444',
    status: 'in_progress',
    service_type: 'moto_standard',
    ride_mode: 'passenger',
    payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352,
    pickup_lng: -82.3597,
    dropoff_lat: 23.1437,
    dropoff_lng: -82.3816,
    estimated_fare_cup: 1544,
    estimated_fare_trc: 1544,
    discount_amount_cup: 0,
    final_fare_cup: null,
    tip_amount: 0,
    wallet_ratio: null,
    is_split: false,
    estimated_distance_m: 2600,
    estimated_duration_s: 600,
    created_at: new Date(Date.now() - 15 * 60_000).toISOString(),
    accepted_at: new Date(Date.now() - 14 * 60_000).toISOString(),
    pickup_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    finish_requested_at: null,
    corporate_account_id: null,
    is_scheduled: false,
    scheduled_at: null,
    ...extra,
  };
}

/** A rider text in Spanish; throws when the key is missing. */
const rt = (key: string, values: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...values });

const line = () => document.querySelector<HTMLElement>('[data-testid="ride-payment-line"]');

let backend: FakeSupabase;

async function showRide(extra: Record<string, unknown> = {}, as: string = RIDER_ID): Promise<void> {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride(extra)]));
  await backend.signIn({ id: as, phone: '+5350000001' });
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain('Capitolio'));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
});

afterEach(() => {
  vi.useRealTimers();
});

const splitRow = (accepted: boolean) => ({
  id: '55555555-5555-4555-8555-555555555555',
  ride_id: RIDE_ID,
  user_id: '66666666-6666-4666-8666-666666666666',
  share_pct: 50,
  accepted_at: accepted ? new Date().toISOString() : null,
  payment_status: 'pending',
  created_at: new Date().toISOString(),
});

describe('web /track: the payment line (TG-109)', () => {
  it('a cash ride on the way: the method and "~", with the estimate note', async () => {
    await showRide();
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.textContent).toContain(rt('ride_payment.before_cash', { amount: `~${formatCUP(1544)}` }));
    expect(line()?.textContent).toContain(rt('ride_payment.note_estimate'));
  });

  it('at the destination: "Paga ~1,544 CUP en efectivo", announced', async () => {
    await showRide({ status: 'arrived_at_destination' });
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.textContent).toContain(rt('ride_payment.arrived_cash', { amount: `~${formatCUP(1544)}` }));
    expect(line()?.getAttribute('role')).toBe('status');
  });

  it.each([
    ['a delivery', { ride_mode: 'cargo', service_type: 'mensajeria' }],
    ['a ride for another person', { requester_rides_along: false }],
  ])('%s at the destination keeps the neutral wording', async (_name, over) => {
    await showRide({ status: 'arrived_at_destination', ...over });
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.textContent).toContain(rt('ride_payment.before_cash', { amount: `~${formatCUP(1544)}` }));
    expect(line()?.textContent).not.toContain(rt('ride_payment.arrived_cash', { amount: `~${formatCUP(1544)}` }));
  });

  it('a TriciCoin ride: from the balance, in TriciCoin, and what happens if it falls short', async () => {
    await showRide({ payment_method: 'tricicoin' });
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(1544)}` }));
    expect(line()?.textContent).toContain(rt('ride_payment.note_wallet_short'));
  });

  it('a closed mixed ride: what the server recorded, without "~"', async () => {
    await showRide({
      status: 'completed',
      payment_method: 'mixed',
      final_fare_cup: 1544,
      final_fare_trc: 1544,
      wallet_amount_cup: 1000,
      cash_amount_cup: 544,
      completed_at: new Date().toISOString(),
    });
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.textContent).toBe(
      rt('ride_payment.closed_mixed', { wallet: formatTRC(1000), cash: formatCUP(544) }),
    );
    // The old row said "1,000 CUP TriciCoin".
    expect(screenText()).not.toMatch(/CUP TriciCoin/);
  });

  it('a split ride waits for the splits, then says only the rider\'s part', async () => {
    // The splits answer only when the test lets them: until then the line must not show the
    // whole fare as the rider's part.
    let release!: () => void;
    const splitsAnswered = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/rest/v1/ride_splits', async () => {
      await splitsAnswered;
      return json([{
        id: '55555555-5555-4555-8555-555555555555',
        ride_id: RIDE_ID,
        user_id: '66666666-6666-4666-8666-666666666666',
        share_pct: 50,
        accepted_at: new Date().toISOString(),
        payment_status: 'pending',
        created_at: new Date().toISOString(),
      }]);
    });
    await showRide({ payment_method: 'tricicoin', is_split: true });
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/ride_splits'))).toBe(true));
    expect(line()).toBeNull();

    release();
    await waitFor(() => expect(line()).not.toBeNull());
    expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(772)}` }));
  });

  it('an invitee who accepts mid-step: the line and the split card say the same part', async () => {
    // Fake timers that still run, so the page loads; the 20 s poll is then jumped over.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let accepted = false;
    backend.onPath('/rest/v1/ride_splits', () => json([splitRow(accepted)]));
    await showRide({ status: 'driver_en_route', payment_method: 'tricicoin', is_split: true });
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(1544)}` })));

    accepted = true;
    await advance(20_000);
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(772)}` })));
    // The split card reads the same list, in master's label and CUP format (TG-84).
    expect(screenText()).toContain(`${rt('ride.split_estimated_share')} ~${formatCUP(772)}`);
  }, 30000);

  it('a first read of the splits that fails is retried, then the line shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let fail = true;
    backend.onPath('/rest/v1/ride_splits', () =>
      // A completed ride: the accepted invite was charged. One still unpaid leaves the
      // requester's part unknown (TG-111) and the line waits for it.
      (fail ? json({ message: 'timeout' }, { status: 500 }) : json([{ ...splitRow(true), payment_status: 'paid', amount_trc: 772 }])));
    await showRide({ status: 'completed', payment_method: 'tricicoin', is_split: true, final_fare_cup: 1544, final_fare_trc: 1544 });
    expect(line()).toBeNull();

    fail = false;
    await advance(20_000);
    await waitFor(() => expect(line()).not.toBeNull());
  }, 30000);

  it('a closed split ride says how the requester paid only once every invitee is charged (TG-111)', async () => {
    // complete_ride_and_pay charged the accepted invite, but the read still has it unpaid: the
    // ride's cash (with the invitee's part in it) must not be said as the requester's.
    backend.onPath('/rest/v1/ride_splits', () => json([splitRow(true)]));
    await showRide({
      status: 'completed', payment_method: 'mixed', is_split: true,
      final_fare_cup: 1544, final_fare_trc: 1544, wallet_amount_cup: 1000, cash_amount_cup: 544,
    });
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/ride_splits'))).toBe(true));
    expect(line()).toBeNull();
  });

  it('someone else looking at the ride sees no payment line and reads no splits', async () => {
    // Since master's guest rides (TG-10) the page does not show another account's ride at all.
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride({ payment_method: 'tricicoin', is_split: true })]));
    await backend.signIn({ id: '77777777-7777-4777-8777-777777777777', phone: '+5350000001' });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Viaje no encontrado'));
    expect(line()).toBeNull();
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/ride_splits'))).toBe(false);
  });
});

// Codex, first round on #1474.
describe('web /track: a split ride that closes with the page open (R1-01)', () => {
  const CLOSED = {
    status: 'completed', payment_method: 'tricicoin', is_split: true, completed_at: new Date().toISOString(),
    final_fare_cup: 1544, final_fare_trc: 1544,
  };
  const PAID = { ...splitRow(true), payment_status: 'paid', amount_trc: 772 };
  const whole = rt('ride_payment.closed_tricicoin', { amount: formatTRC(1544) });
  const splitReads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_splits')).length;

  /** The page on a ride in progress whose invitee has not answered. */
  async function openInProgress() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    backend.onPath('/rest/v1/ride_splits', () => json([splitRow(false)]));
    await showRide({ payment_method: 'tricicoin', is_split: true });
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(1544)}` })));
  }
  /** The driver charges the ride; the page learns it in its own 3 s read. */
  async function close() {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride(CLOSED)]));
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(rt('ride.split_ride_total')));
  }

  it('waits for a read made after the close, also when the first one fails', async () => {
    await openInProgress();
    let fail = true;
    backend.onPath('/rest/v1/ride_splits', () => (fail ? json({ message: 'timeout' }, { status: 500 }) : json([PAID])));
    const before = splitReads();
    await close();
    await waitFor(() => expect(splitReads()).toBeGreaterThan(before));
    expect(line()).toBeNull();
    expect(screenText()).not.toContain(whole);
    fail = false;
    await advance(4_000);
    await waitFor(() => expect(line()?.textContent).toBe(rt('ride_payment.closed_tricicoin', { amount: formatTRC(772) })));
  }, 30_000);

  it('a poll that started before the close and answers after it does not count', async () => {
    await openInProgress();
    let releaseLate!: () => void;
    const late = new Promise<void>((resolve) => { releaseLate = resolve; });
    let releaseAfter!: () => void;
    const after = new Promise<void>((resolve) => { releaseAfter = resolve; });
    let asked = 0;
    backend.onPath('/rest/v1/ride_splits', async () => {
      asked += 1;
      if (asked === 1) { await late; return json([splitRow(false)]); }
      await after;
      return json([PAID]);
    });
    await advance(20_000);
    await waitFor(() => expect(asked).toBe(1));
    await close();
    await waitFor(() => expect(asked).toBe(2));
    releaseLate();
    await advance(100);
    expect(line()).toBeNull();
    expect(screenText()).not.toContain(whole);
    releaseAfter();
    await waitFor(() => expect(line()?.textContent).toBe(rt('ride_payment.closed_tricicoin', { amount: formatTRC(772) })));
  }, 30_000);
});

// Codex, third round on #1474.
describe('web /track: an amount is confirmed, estimated or not said', () => {
  const paid = { status: 'completed', completed_at: new Date().toISOString(), final_fare_cup: 1485, final_fare_trc: 1485 };

  it("a company's shipment: its price, never that the company was charged it (R1-01)", async () => {
    await showRide({ ...paid, payment_method: 'corporate', ride_mode: 'cargo', corporate_account_id: '88888888-8888-4888-8888-888888888888' });
    await waitFor(() => expect(line()?.textContent).toBe('Lo paga tu empresa'));
    expect(document.querySelector('.track-fare')?.textContent).toBe(`${rt('ride.split_ride_total')}${formatCUP(1485)}`);
    expect(screenText()).not.toMatch(/cobrado/i);
  });

  it('a passenger of a company: what the company was charged (00447)', async () => {
    await showRide({ ...paid, payment_method: 'corporate', corporate_account_id: '88888888-8888-4888-8888-888888888888' });
    await waitFor(() => expect(line()?.textContent).toBe(rt('ride_payment.closed_corporate', { amount: formatCUP(1485) })));
    expect(document.querySelector('.track-fare')?.textContent).toContain(tr('fare_detail.total_charged', { ns: 'common' }));
  });

  it.each(['accepted', 'in_progress', 'arrived_at_destination'])('%s: an accepted invite leads over an older mark of the ride, in the line and in "Tu parte" (R1-02)', async (status) => {
    backend.onPath('/rest/v1/ride_splits', () => json([splitRow(true)]));
    await showRide({ status, payment_method: 'tricicoin', is_split: false });
    const key = status === 'arrived_at_destination' ? 'ride_payment.arrived_tricicoin' : 'ride_payment.before_tricicoin';
    await waitFor(() => expect(line()?.textContent).toContain(rt(key, { amount: `~${formatTRC(772)}` })));
    expect(screenText()).toContain(`${rt('ride.split_estimated_share')} ~${formatCUP(772)}`);
    expect(screenText()).not.toContain(formatTRC(1544));
  });

  it.each([[0, 0], [null, null], [1000, 0]])('mixed parts of %s and %s that do not make the fare are not said (R1-04)', async (wallet, cash) => {
    await showRide({ ...paid, payment_method: 'mixed', tip_amount: 100, wallet_amount_cup: wallet, cash_amount_cup: cash });
    await waitFor(() => expect(screenText()).toContain(formatCUP(1585)));
    expect(line()).toBeNull();
    expect(screenText()).not.toMatch(/\b0 (CUP|TriciCoin)/);
  });
});

describe('web /track: what the line says at the edges', () => {
  // R1-03: 00187 leaves it completed, with no final fare and no completed_at.
  it.each(['cash', 'tricicoin', 'mixed'])('a %s ride closed without a charge asks for nothing', async (payment_method) => {
    await showRide({ status: 'completed', payment_method, completed_at: null });
    expect(line()).toBeNull();
    expect(screenText()).not.toContain(rt('ride_payment.arrived_cash', { amount: `~${formatCUP(1544)}` }));
  });

  // R1-05: the wait at the pickup can still add to a fare the discount left at 0.
  it('a discount of the whole fare keeps the method and "~0"', async () => {
    await showRide({ discount_amount_cup: 1544 });
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_cash', { amount: `~${formatCUP(0)}` })));
  });
});
