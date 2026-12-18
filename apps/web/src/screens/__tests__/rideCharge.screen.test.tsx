// ============================================================
// What the web tells a passenger they paid (TG-123): /track/[id], /rides and
// /rides/[id]. A canceled ride has no final fare, and the three pages showed
// its estimate as "Tarifa final", as a bold price and as a fare breakdown.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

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
import RidesPage from '@/app/rides/page';
import RideDetailPage from '@/app/rides/[id]/page';

const RIDE = {
  id: RIDE_ID,
  customer_id: RIDER_ID,
  driver_id: null,
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'Capitolio, Centro Habana',
  dropoff_address: 'Hotel Nacional, Vedado',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1437,
  dropoff_lng: -82.3816,
  estimated_fare_cup: 4012,
  estimated_fare_trc: 4012,
  final_fare_cup: null,
  final_fare_trc: null,
  discount_amount_cup: 400,
  cancellation_fee_cup: 0,
  wait_time_charge_cup: 0,
  tip_amount: 0,
  surge_multiplier: 1,
  estimated_distance_m: 2600,
  estimated_duration_s: 600,
  created_at: '2026-12-08T15:00:00Z',
  is_scheduled: false,
  scheduled_at: null,
};
const CANCELED = { status: 'canceled', canceled_at: '2026-12-08T15:10:00Z' };
const COMPLETED = {
  status: 'completed', completed_at: '2026-12-08T15:30:00Z',
  final_fare_cup: 3612, final_fare_trc: 3612, tip_amount: 100,
};
const SPLIT = {
  id: '44444444-4444-4444-8444-444444444444',
  user_id: '55555555-5555-4555-8555-555555555555',
  ride_id: RIDE_ID,
  share_pct: 50,
  accepted_at: '2026-12-08T15:04:00Z',
};

let backend: FakeSupabase;

async function show(Page: () => ReactNode, ride: Record<string, unknown>): Promise<string> {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, ...ride }]));
  await renderScreen(Page);
  await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
  return screenText();
}

/** Text with no spaces: a label and its amount are separate elements. */
const tight = (text: string) => text.replace(/\s+/g, '');

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

describe.each([
  ['/track/[id]', TrackRidePage],
  ['/rides/[id]', RideDetailPage],
])('web %s', (_path, Page) => {
  it.each(['cash', 'tricicoin', 'mixed'])('a canceled %s ride says nothing was charged and shows no amount', async (payment_method) => {
    const text = await show(Page, { ...CANCELED, payment_method });
    expect(text).toContain('No se cobró nada');
    for (const gone of ['Tarifa final', 'Total final', 'Desglose de tarifa', 'Descuento', 'Pago mixto', 'CUP']) {
      expect(text).not.toContain(gone);
    }
  });

  it('an old canceled ride that paid a fee shows the fee', async () => {
    const text = await show(Page, { ...CANCELED, cancellation_fee_cup: 200 });
    expect(tight(text)).toMatch(/Tarifadecancelación:?200CUP/);
    expect(text).not.toContain('No se cobró nada');
  });

  it('a ride in progress shows the estimate with the discount, not a final fare', async () => {
    const text = await show(Page, { status: 'in_progress', payment_method: 'mixed' });
    expect(tight(text)).toContain('Tarifaestimada3,612CUP');
    for (const gone of ['Tarifa final', 'Total final', 'Pago mixto']) expect(text).not.toContain(gone);
  });

  it('a completed ride shows what was charged, with the discount off once and the tip', async () => {
    const text = await show(Page, COMPLETED);
    expect(tight(text)).toMatch(/(Tarifafinal|Totalfinal)3,712CUP/);
    expect(text).not.toContain('Tarifa estimada');
  });

  it('shows the requester share with the tip and only the recorded TriciCoin debit for the invitee', { timeout: 30_000 }, async () => {
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [
      { ...SPLIT, payment_status: 'paid', amount_trc: 1500 },
      { ...SPLIT, id: 'pending', share_pct: 25, accepted_at: null, payment_status: 'pending', amount_trc: null },
    ]));
    await show(Page, {
      ...COMPLETED, payment_method: 'mixed', is_split: true,
      final_fare_cup: 4569, final_fare_trc: 4569, cash_amount_cup: 785, wallet_amount_cup: 3784,
    });
    await waitFor(() => expect(tight(screenText())).toContain('Tuparte2,384CUP'));
    expect(tight(screenText())).toContain('Totaldelviaje4,669CUP');
    expect(tight(screenText())).toContain('CobradoenTriciCoin:1,500CUP');
    expect(screenText()).not.toContain('785 CUP');
    expect(screenText()).not.toContain('50%');
  });
});

describe('web tracking splits', { timeout: 30_000 }, () => {
  // TG-111 B1: the line saying how it was paid is the requester's own wallet and cash, never an
  // invitee's. Since TG-109 it is the payment line ("Cobrado de tu saldo · En efectivo").
  const paidLine = (wallet: number, cash: number) =>
    tr('ride_payment.closed_mixed', { ns: 'rider', wallet: formatTRC(wallet), cash: formatCUP(cash) });
  it.each([
    ['an invitee paid their part', [{ ...SPLIT, payment_status: 'paid', amount_trc: 2285 }],
      { wallet_amount_cup: 3285, cash_amount_cup: 1284 }, paidLine(1000, 1284)],
    ['no invitee is left', [{ ...SPLIT, accepted_at: null, payment_status: 'pending', amount_trc: null }],
      { wallet_amount_cup: 1000, cash_amount_cup: 3569 }, paidLine(1000, 3569)],
  ] as const)('a mixed split ride says what the requester paid in cash when %s', async (_name, rows, money, expected) => {
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [...rows]));
    await show(TrackRidePage, {
      ...COMPLETED, payment_method: 'mixed', is_split: true,
      final_fare_cup: 4569, final_fare_trc: 4569, tip_amount: 0, ...money,
    });
    await waitFor(() => expect(screenText()).toContain(expected));
  });

  it('explains equal shares, acceptance and TriciCoin before an invitation', async () => {
    await show(TrackRidePage, { status: 'accepted', payment_method: 'tricicoin' });
    expect(screenText()).toContain('La tarifa se divide en partes iguales.');
    expect(screenText()).toContain('La otra persona tiene que aceptar la invitación.');
    expect(screenText()).toContain('Cada persona paga su parte con su TriciCoin.');
  });

  it('keeps the estimates in CUP after pickup and removes the invite controls', async () => {
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [{ ...SPLIT, payment_status: 'pending' }]));
    await show(TrackRidePage, {
      status: 'in_progress', payment_method: 'tricicoin', is_split: true,
      estimated_fare_cup: 4569, estimated_fare_trc: 4569, discount_amount_cup: 0,
    });
    await waitFor(() => expect(tight(screenText())).toContain('Tuparteestimada2,284CUP'));
    expect(screenText()).toContain('2,285 CUP');
    expect(screenText()).not.toContain('50%');
    expect([...document.querySelectorAll('button')].map((button) => button.textContent?.trim())).not.toContain('Invitar');
  });
});

describe('web /rides', () => {
  const prices = () => [...document.querySelectorAll('.ride-fare')].map((el) => el.textContent);

  it('a canceled ride has no price', async () => {
    const text = await show(RidesPage, CANCELED);
    expect(text).toContain('No se cobró nada');
    expect(text).not.toContain('CUP');
    expect(prices()).toEqual([]);
  });

  it('a completed ride keeps its price', async () => {
    await show(RidesPage, COMPLETED);
    expect(prices()).toEqual(['3,712 CUP']);
  });
});
