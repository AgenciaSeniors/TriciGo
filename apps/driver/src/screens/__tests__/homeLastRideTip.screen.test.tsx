// ============================================================
// Driver home: the last ride's "+2,210 CUP" follows the server's row (TG-110 m3 B3).
//
// The figure was stored once, when the summary closed. A tip the passenger leaves afterwards
// moved the day's total (2,310) but not that ride's figure (2,210). The home now reconciles it
// with the day's earnings read, by ride id and owner, and the payment is not called again.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Notifications from 'expo-notifications';
import { formatCUP } from '@tricigo/utils';
import { advance, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })),
    configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  },
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLastRideStore } from '@/stores/lastRide.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
const USER = { id: '11111111-1111-4111-8111-1111111111c1', full_name: 'Ana Uno', role: 'driver', email: null };
const PROFILE = '22222222-2222-4222-8222-2222222222c1';
const RIDE = '33333333-3333-4333-8333-3333333333c1';
const summary = () => (document.querySelector('[data-testid="home-summary"]') as HTMLElement | null)?.textContent ?? '';
const param = (req: FakeRequest, key: string) => new URL('http://x' + req.path).searchParams.get(key);

describe('m3 B3: a tip after closing the summary reaches the last ride\'s figure', { timeout: 60_000 }, () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('the day\'s total and the last ride both show 2,310 CUP, without charging again', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-18T15:00:00Z') });
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true } as never);
    let tip = 0;
    let charges = 0;
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => { charges += 1; return json(null); });
    backend.onPath('/rest/v1/rides', (req) => {
      const yesterday = req.path.includes('completed_at=lt.');
      const mine = (param(req, 'driver_id') ?? '') === `eq.${PROFILE}`;
      return restRowsResponse(req, mine && !yesterday ? [{
        id: RIDE, status: 'completed', final_fare_cup: 2600, estimated_fare_cup: 2600, tip_amount: tip,
        completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 390 }],
      }] : []);
    });
    useAuthStore.setState({ sessionUserId: undefined, sessionGeneration: 0 });
    useAuthStore.getState().setUser(USER as never);
    await backend.signIn(USER);
    useDriverStore.setState({
      profile: { id: PROFILE, user_id: USER.id, status: 'approved', is_online: false } as never,
      isOnline: false, isProfileLoaded: true,
    } as never);
    // The summary was closed without a tip.
    useLastRideStore.getState().setLast({ driverId: PROFILE, rideId: RIDE, netCup: 2210 });
    await renderScreen(HomeScreen);
    await advance(0);
    const plus = (n: number) => tr('home.last_ride_earning', { ...D, amount: formatCUP(n) });
    expect(summary()).toContain(formatCUP(2210));
    expect(summary()).toContain(plus(2210));

    tip = 100; // recorded by the server after the close
    await advance(60_000);
    await advance(0);
    expect(summary()).toContain(`${formatCUP(2310)}1 viaje`);
    expect(summary()).toContain(plus(2310));
    expect(summary()).not.toContain(plus(2210));
    expect(charges).toBe(0);
  });
});

// ============================================================
// TG-110 m3 round 2, B3: the late commission of a ride closed without it (lost answer, replay)
// completes the figure stored at close. It must not make that ride "newer" than the day's read
// that started after the close: the read has the tip left later, and it keeps deciding.
// ============================================================
import { act } from 'react';
import { rideService } from '@tricigo/api';
import { useDriverRideActions } from '@/hooks/useDriverRide';
import { useDriverRideStore } from '@/stores/ride.store';

let closeSummary: () => void = () => {};
function CloseProbe() {
  closeSummary = useDriverRideActions().clearCompletedTrip;
  return null;
}

describe('m3 B3 round 2: a late commission never hides a later tip', { timeout: 60_000 }, () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  async function setUp() {
    vi.useFakeTimers({ now: Date.parse('2026-12-18T15:00:00Z') });
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true } as never);
    const state = { tip: 0, charges: 0 };
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => { state.charges += 1; return json(null); });
    backend.onPath('/rest/v1/rides', (req) => {
      const yesterday = req.path.includes('completed_at=lt.');
      const mine = (param(req, 'driver_id') ?? '') === `eq.${PROFILE}`;
      return restRowsResponse(req, mine && !yesterday ? [{
        id: RIDE, status: 'completed', final_fare_cup: 2600, estimated_fare_cup: 2600, tip_amount: state.tip,
        completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 390 }],
      }] : []);
    });
    let release: (c: number) => void = () => {};
    vi.spyOn(rideService, 'getDriverFareMoney').mockImplementation(() => new Promise((r) => {
      release = (commissionCup) => r({ commissionCup, commissionRate: 0.15, subsidyCup: 0 });
    }));
    useAuthStore.setState({ sessionUserId: undefined, sessionGeneration: 0 });
    useAuthStore.getState().setUser(USER as never);
    await backend.signIn(USER);
    useDriverStore.setState({
      profile: { id: PROFILE, user_id: USER.id, status: 'approved', is_online: false } as never,
      isOnline: false, isProfileLoaded: true,
    } as never);
    useLastRideStore.setState({ last: null });
    // A close confirmed by reading the ride: no commission on the row.
    useDriverRideStore.setState({ activeTrip: {
      id: RIDE, status: 'completed', final_fare_cup: 2600, estimated_fare_cup: 2600, tip_amount: 0, driver_id: PROFILE,
    } as never });
    await renderScreen(CloseProbe);
    await act(async () => closeSummary());
    expect(useLastRideStore.getState().last).toMatchObject({ rideId: RIDE, netCup: null });
    return { state, release: (c: number) => release(c) };
  }

  const plus = (n: number) => tr('home.last_ride_earning', { ...D, amount: formatCUP(n) });

  it('day\'s read (with the tip) first, then the commission: 2,310 CUP in both figures', async () => {
    const { state, release } = await setUp();
    state.tip = 100;
    await renderScreen(HomeScreen);
    await advance(0);
    expect(summary()).toContain(`${formatCUP(2310)}1 viaje`);
    expect(summary()).toContain(plus(2310));
    await act(async () => { release(390); await Promise.resolve(); });
    await advance(0);
    expect(summary()).toContain(`${formatCUP(2310)}1 viaje`);
    expect(summary()).toContain(plus(2310));
    expect(summary()).not.toContain(plus(2210));
    expect(state.charges).toBe(0);
  });

  it('commission first, then the tip and the day\'s read: 2,310 CUP in both figures', async () => {
    const { state, release } = await setUp();
    await act(async () => { release(390); await Promise.resolve(); });
    expect(useLastRideStore.getState().last?.netCup).toBe(2210);
    await renderScreen(HomeScreen);
    await advance(0);
    expect(summary()).toContain(plus(2210));
    state.tip = 100;
    await advance(60_000);
    await advance(0);
    expect(summary()).toContain(`${formatCUP(2310)}1 viaje`);
    expect(summary()).toContain(plus(2310));
    expect(state.charges).toBe(0);
  });
});
