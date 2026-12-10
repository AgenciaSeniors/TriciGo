// ============================================================
// Web ride history (/rides): paging and disputed rides.
//
// The pages go by offset. A ride that ends between two "Cargar más viajes"
// shifts the next page down by one, so it starts with a ride already on
// screen, and the list showed it twice. A ride also left the history as soon
// as the rider opened a dispute.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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

const query = (req: FakeRequest) => new URL(req.path, 'http://x').searchParams;
const isHistory = (req: FakeRequest) => req.path.startsWith('/rest/v1/rides') && (query(req).get('status') ?? '').startsWith('in.');

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // Answers like PostgREST: the statuses asked for, then offset and limit.
  backend.onPath('/rest/v1/rides', (req) => {
    if (!isHistory(req)) return emptyRestResponse(req);
    const q = query(req);
    const statuses = q.get('status')!.slice('in.('.length, -1).split(',');
    const from = Number(q.get('offset') ?? 0);
    const rows = history.filter((r) => statuses.includes(r.status as string)).slice(from, from + Number(q.get('limit')));
    return restRowsResponse(req, rows);
  });
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

const times = (text: string) => screenText().split(text).length - 1;
const LOAD_MORE = tr('rides.load_more_aria', { ns: 'web' });

describe('web /rides', () => {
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
});
