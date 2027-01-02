// ============================================================
// Web /track/[id]: what the line says for every way to pay, on the way, at the
// destination and closed (TG-109). The same rides and the same sentences as the
// app (@tricigo/screen-test/payment-table), on the real page against the fake backend.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { PAYMENT_CASES, PAYMENT_RIDE, type PaymentCase } from '@tricigo/screen-test/payment-table';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import TrackRidePage from '@/app/track/[id]/page';

let backend: FakeSupabase;
const line = () => document.querySelector<HTMLElement>('[data-testid="ride-payment-line"]');
const splitReads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_splits')).length;

async function show(c: PaymentCase, over: Record<string, unknown>, closed: boolean) {
  const ride = {
    id: RIDE_ID, customer_id: RIDER_ID, driver_id: '44444444-4444-4444-8444-444444444444',
    pickup_address: 'Capitolio, Centro Habana', dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    estimated_distance_m: 2600, estimated_duration_s: 600, is_scheduled: false, scheduled_at: null, finish_requested_at: null,
    created_at: new Date(Date.now() - 15 * 60_000).toISOString(), accepted_at: new Date(Date.now() - 14 * 60_000).toISOString(),
    ...PAYMENT_RIDE, ...c.ride, ...(closed ? { ...c.charged, completed_at: new Date().toISOString() } : {}), ...over,
  };
  const splits = c.splits?.[closed ? 'charged' : 'open'];
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  backend.onPath('/rest/v1/ride_splits', (req) =>
    splits === 'unread' ? json({ message: 'timeout' }, { status: 500 }) : restRowsResponse(req, (splits ?? []).map((s) => ({ ...s, ride_id: RIDE_ID }))));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
  await renderScreen(TrackRidePage);
  await waitFor(() => expect(screenText()).toContain('Capitolio'));
  if (splits) await waitFor(() => expect(splitReads()).toBeGreaterThan(0));
}

/** The sentence, or no line at all. */
async function says(sentence: string | null) {
  if (sentence == null) { await flush(); expect(line()).toBeNull(); return; }
  await waitFor(() => expect(line()?.querySelector('.track-payment-line-main')?.textContent).toBe(sentence));
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
});

describe.each(PAYMENT_CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
  // Back in the search after an invite, the ride has its mark for long (00612).
  const staleMark = Array.isArray(c.splits?.open) && !c.ride.is_split;
  it.each(staleMark ? ['accepted', 'in_progress'] : ['searching', 'accepted', 'in_progress'])('%s', async (status) => {
    await show(c, { status, ...(status === 'searching' ? { driver_id: null, accepted_at: null } : {}) }, false);
    await says(c.rider.way);
  });
  it('at the destination', async () => {
    await show(c, { status: 'arrived_at_destination' }, false);
    await says(c.rider.arrived);
  });
  it('closed', async () => {
    await show(c, { status: 'completed' }, true);
    await says(c.rider.closed);
    // Nothing the server closed is said as an estimate, nor the other way round.
    expect(line()?.textContent ?? '').not.toContain('~');
  });
});
