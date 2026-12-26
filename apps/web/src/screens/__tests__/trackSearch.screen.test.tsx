// ============================================================
// TG-18, point 12: how many drivers are looking at the request, and when to offer help (/track/[id]).
//
// The page counted only the drivers with the card open (presence). The rider app adds the ones who
// hold a live offer (get_ride_offer_stats) and says the larger: with two offers out and one card
// open, the web said one driver and the app two. "Pedir ayuda" waits while a driver is looking.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { advance, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
// Presence goes over realtime, which the fake backend does not have.
const presence = vi.hoisted(() => ({ drivers: [] as { driver_id: string }[] }));
vi.mock('@/hooks/useSearchingDrivers', () => ({ useSearchingDrivers: () => ({ drivers: presence.drivers }) }));

import TrackRidePage from '@/app/track/[id]/page';
import { serveRide, type TrackServer } from './trackServer';

vi.setConfig({ testTimeout: 20_000 });

const STATS = '/rest/v1/rpc/get_ride_offer_stats';
const reviewing = (count: number) => i18n.t('track.drivers_reviewing', { ns: 'web', lng: 'es', count });
const HELP = tr('track.support_help_cta', { ns: 'web' });
const ANY_COUNT = /conductor(es)? revisando/;

let server: TrackServer;
let offers: () => Response | Promise<Response>;
const statsReads = () => server.backend.requests.filter((r) => r.path.startsWith(STATS)).length;

async function open(secondsSearching: number, extra: Record<string, unknown> = {}) {
  server = await serveRide({
    status: 'searching', driver_id: null, driver_redispatch_at: null,
    created_at: new Date(Date.now() - secondsSearching * 1000).toISOString(), ...extra,
  });
  server.backend.onPath(STATS, () => offers());
  await renderScreen(TrackRidePage);
}

beforeEach(() => {
  presence.drivers = [];
  offers = () => json([{ pending_count: 0 }]);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});
afterEach(() => { vi.useRealTimers(); });

describe('the count and the help, as in the app', () => {
  it.each([
    // seconds, live offers, cards open, count shown, help offered
    [600, 2, 1, 2, false],
    [600, 0, 1, 1, false],
    [600, 2, 0, 2, true],
    [600, 0, 0, null, true],
    [44, 0, 0, null, false],
    [46, 0, 0, null, true],
  ])('%i s searching, %i offers and %i cards open', async (seconds, pending, open_, count, help) => {
    presence.drivers = Array.from({ length: open_ }, (_, i) => ({ driver_id: `d${i}` }));
    offers = () => json([{ pending_count: pending }]);
    await open(seconds);
    if (count) await waitFor(() => expect(screenText()).toContain(reviewing(count)));
    else {
      await waitFor(() => expect(statsReads()).toBeGreaterThan(0));
      expect(screenText()).not.toMatch(ANY_COUNT);
    }
    await waitFor(() => expect(screenText().includes(HELP)).toBe(help));
  });
});

describe('reading the offers', () => {
  it('follows the server, and a failed read keeps the last count', async () => {
    offers = () => json([{ pending_count: 2 }]);
    await open(20);
    await waitFor(() => expect(screenText()).toContain(reviewing(2)));

    offers = () => json({ message: 'no' }, { status: 500 });
    await advance(3_000);
    expect(screenText()).toContain(reviewing(2));

    offers = () => json([{ pending_count: 1 }]);
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(reviewing(1)));

    offers = () => json([{ pending_count: 0 }]);
    await advance(3_000);
    await waitFor(() => expect(screenText()).not.toMatch(ANY_COUNT));
  });

  it('asks one at a time: a slow answer does not pile up requests', async () => {
    let answer!: (r: Response) => void;
    offers = () => new Promise<Response>((resolve) => { answer = resolve; });
    await open(20);
    await waitFor(() => expect(statsReads()).toBe(1));
    await advance(12_000);
    expect(statsReads()).toBe(1);
    offers = () => json([{ pending_count: 1 }]);
    await act(async () => { answer(json([{ pending_count: 3 }])); });
    await waitFor(() => expect(screenText()).toContain(reviewing(3)));
    await advance(3_000);
    expect(statsReads()).toBe(2);
  });

  it('stops when a driver accepts, and an answer of the search that ended says nothing', async () => {
    let answer!: (r: Response) => void;
    offers = () => new Promise<Response>((resolve) => { answer = resolve; });
    await open(20);
    await waitFor(() => expect(statsReads()).toBe(1));
    server.ride = { ...server.ride, status: 'accepted', driver_id: '22222222-2222-4222-8222-222222222222' };
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(tr('track.step_accepted', { ns: 'web' })));
    await act(async () => { answer(json([{ pending_count: 3 }])); });
    await advance(9_000);
    expect(screenText()).not.toMatch(ANY_COUNT);
    expect(statsReads()).toBe(1);
  });

  it('a new search of the same ride (the driver canceled) does not start with the old count', async () => {
    offers = () => json([{ pending_count: 2 }]);
    await open(20);
    await waitFor(() => expect(screenText()).toContain(reviewing(2)));
    offers = () => new Promise<Response>(() => undefined);
    server.ride = { ...server.ride, driver_redispatch_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    await advance(3_000);
    await waitFor(() => expect(screenText()).toContain(tr('ride.driver_redispatch_notice', { ns: 'rider' })));
    expect(screenText()).not.toMatch(ANY_COUNT);
  });
});
