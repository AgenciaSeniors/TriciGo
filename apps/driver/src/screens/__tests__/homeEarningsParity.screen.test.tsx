// TG-97: real Home and Ganancias reads with a fake HTTP backend. The final
// snapshot must survive the home query, even when the estimate appears first.
import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSupabaseClient } from '@tricigo/api';
import { formatCUP } from '@tricigo/utils';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import HomeScreen from '../../../app/(tabs)/index';
import EarningsScreen from '../../../app/(tabs)/earnings';
import { cubanLight } from '@tricigo/theme';
import { hex, parseColor } from './support/nativewindColors';

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: ReactNode }) =>
    createElement('div', { 'data-gradient': '' }, children),
}));

// Native map and Android overlay are outside the money read being exercised.
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
// The trip view pulls Reanimated's native module (TripSheetViewport); no trip is active here.
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({
  isDriverOverlayAvailable: false,
  default: { hideBubble: vi.fn(), canDrawOverlays: () => false, showBubble: vi.fn() },
}));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
// Registering OS background tasks requires a native runtime; earnings use only HTTP.
vi.mock('expo-task-manager', () => ({
  defineTask: vi.fn(),
  isTaskRegisteredAsync: vi.fn(async () => false),
}));

const DRIVER = 'd0000000-0000-4000-8000-000000000097';
const PROFILE = 'df000000-0000-4000-8000-000000000097';
let backend: FakeSupabase;
let liveRate: number;
/** Havana mid-day; minute :10 is no zone's midnight. */
const NOW = new Date('2026-12-13T17:10:00Z');

beforeEach(async () => {
  // Home counts the Havana day and Ganancias the phone's day. The rides end one minute before this
  // instant, and no time zone has a midnight between them (whole, half and quarter hours fall on :00,
  // :15, :30 and :45), so both windows include them in any zone the tests run in. The clock keeps
  // moving, so a failing waitFor reaches its own deadline.
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  liveRate = 0.15;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/platform_config', (req) => {
    const key = new URL('http://x' + req.path).searchParams.get('key');
    return restRowsResponse(req, key === 'eq.commission_rate' ? [{ value: liveRate }] : []);
  });
  const lastToday = NOW.getTime() - 60_000;
  const rows = [0, 1].flatMap((daysAgo) => Array.from({ length: 3 }, (_, index) => ({
    id: 'tg97-' + daysAgo + '-' + index,
    status: index === 1 ? 'disputed' : 'completed',
    created_at: new Date(lastToday - daysAgo * 86400_000 - 1200_000).toISOString(),
    completed_at: new Date(lastToday - daysAgo * 86400_000).toISOString(),
    final_fare_cup: 1003,
    estimated_fare_cup: 1003,
    tip_amount: 0,
    actual_duration_s: 1200,
    ride_pricing_snapshots: [
      { snapshot_type: 'estimate', commission_amount: 999 },
      { snapshot_type: 'final', commission_amount: 150 },
    ],
  })));
  backend.onPath('/rest/v1/rides', (req) => {
    const query = new URL('http://x' + req.path).searchParams;
    const filters = query.getAll('completed_at');
    const from = filters.find((p) => p.startsWith('gte.'))?.slice(4);
    const until = filters.find((p) => p.startsWith('lt.'))?.slice(3);
    const through = filters.find((p) => p.startsWith('lte.'))?.slice(4);
    if (!from) return emptyRestResponse(req); // Active-trip reads have no earnings window.
    const selected = query.get('select') ?? '';
    return json(rows.filter((row) => row.completed_at >= from
      && (!until || row.completed_at < until) && (!through || row.completed_at <= through))
      .map(({ ride_pricing_snapshots: snapshots, ...row }) => ({
        ...row,
        // Like PostgREST: a query that did not select the relation cannot read it.
        ...(selected.includes('ride_pricing_snapshots') ? { ride_pricing_snapshots: snapshots } : {}),
      })));
  });
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER, full_name: 'Test Driver' } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER, is_online: true } as never, isOnline: true });
  useDriverRideStore.setState({ activeTrip: null, incomingRequests: [] });
  useLocationStore.setState({ latitude: 23.135, longitude: -82.359 });
  // Realtime subscriptions do not open sockets. The queries and calculations stay real.
  const client = getSupabaseClient();
  const realChannel = client.channel.bind(client);
  vi.spyOn(client, 'channel').mockImplementation((...args) => {
    const channel = realChannel(...args);
    vi.spyOn(channel, 'subscribe').mockReturnValue(channel);
    return channel;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TG-97 home and earnings parity', { timeout: 30_000 }, () => {
  it.each([0.15, 0.20])('uses each final snapshot with live commission %s', async (rate) => {
    liveRate = rate;
    const home = await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toContain('2,559 CUP'));
    expect(screenText()).not.toMatch(/[$↗]/);
    // The yesterday recap is visible only off shift; today is visible online.
    await act(async () => {
      useDriverStore.setState((state) => ({
        isOnline: false,
        profile: state.profile ? { ...state.profile, is_online: false } : null,
      }));
    });
    await waitFor(() => expect(screenText()).toContain(tr('home.yesterday_recap', {
      ns: 'driver', amount: '2,559 CUP', trips: 3,
    })));
    expect(screenText()).not.toMatch(/[$↗]/);
    await home.unmount();
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(2559)));
  });

  // TG-36: what TriciGo pays for a promotion is in Hoy; a read that failed never shows a total without it.
  it('counts the promotion subsidy, and shows no total while it cannot be read', async () => {
    const completed = new Date(NOW.getTime() - 60_000).toISOString();
    backend.onPath('/rest/v1/rides', (req) => (req.path.includes('completed_at=gte') && !req.path.includes('completed_at=lt.')
      ? json([{
          id: 'tg36', status: 'completed', created_at: completed, completed_at: completed, final_fare_cup: 1500, estimated_fare_cup: 2000,
          discount_amount_cup: 500, shared_ride_discount_cup: 0, tip_amount: 0,
          ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 225 }],
        }])
      : emptyRestResponse(req)));
    // The home also shows the TriciCoin balance (TG-110): one that is not 0, so «0 CUP» can only be the day's.
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 7350, held_balance: 0 }]));
    let fails = true;
    const asked = vi.fn();
    backend.onPath('/rest/v1/ledger_transactions', () => {
      asked();
      return fails ? json({ code: '57014', message: 'timeout' }, { status: 500 })
        : json([{ idempotency_key: 'promo_subsidy:tg36', ledger_entries: [{ amount: 425 }] }]);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await renderScreen(HomeScreen);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await act(async () => { await new Promise((done) => setTimeout(done, 100)); });
    // Neither the fare without it nor "0 CUP": it is not known, and it can be asked again.
    expect(screenText()).not.toContain('1,275 CUP');
    expect(screenText()).not.toMatch(/(^|\D)0 CUP/);
    expect(screenText()).toContain(tr('earnings.amount_unread', { ns: 'driver' }));
    fails = false;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('1,700 CUP'));
  });
});

it.each([
  [HomeScreen, 'home.earnings_today_label'],
  [EarningsScreen, 'earnings.breakdown_net'],
] as const)('paints %s earnings with one solid surface', async (Screen, labelKey) => {
  await renderScreen(Screen);
  const label = await waitFor(() => getByText(tr(labelKey, { ns: 'driver' })));
  const card = label.parentElement!.parentElement!;
  expect(card.querySelector('[data-gradient]')).toBeNull();
  expect(hex(parseColor(getComputedStyle(card).backgroundColor)!)).toBe(cubanLight.bg.elev1);
});
