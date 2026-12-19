// ============================================================
// Driver home: a change of account never leaves the previous driver's money on screen
// (TG-110 m2 B1). useAuth moves the session to B (sessionUserId) before B's user and profile load;
// until they do, the auth store still holds A. From the moment the session is B, nothing of A
// (balance, today's earnings, last ride) shows, and A's answers still on their way are dropped.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import * as Notifications from 'expo-notifications';
import { formatCUP } from '@tricigo/utils';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
const A = { id: '11111111-1111-4111-8111-11111111111a', full_name: 'Ana Uno', role: 'driver', email: null };
const B = { id: '11111111-1111-4111-8111-11111111111b', full_name: 'Beto Dos', role: 'driver', email: null };
const PROFILE_A = '22222222-2222-4222-8222-22222222222a';
const PROFILE_B = '22222222-2222-4222-8222-22222222222b';
const BALANCE = { [A.id]: 7350, [B.id]: 4210 } as Record<string, number>;
const summary = () => (document.querySelector('[data-testid="home-summary"]') as HTMLElement | null)?.textContent ?? '';
const param = (req: FakeRequest, key: string) => new URL('http://x' + req.path).searchParams.get(key);

describe('home on a change of account (TG-110 m2 B1)', { timeout: 30_000 }, () => {
  let holdA = false;
  let bHasRides = false;
  const heldA: Array<() => void> = [];
  beforeEach(async () => {
    holdA = false; bHasRides = false; heldA.length = 0;
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
      { status: 'granted', granted: true, canAskAgain: true } as never,
    );
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    const late = async <T,>(isA: boolean, answer: () => T): Promise<T> => {
      if (isA && holdA) await new Promise<void>((r) => heldA.push(r));
      return answer();
    };
    backend.onPath('/rest/v1/wallet_accounts', (req) => {
      const uid = (param(req, 'user_id') ?? '').replace('eq.', '');
      const isTc = param(req, 'account_type') === 'eq.tricicoin';
      return late(uid === A.id, () => restRowsResponse(req, isTc ? [{ balance: BALANCE[uid] ?? 0, held_balance: 0 }] : []));
    });
    // Today: A earned 2,550 (3,000 − 450); B nothing yet.
    backend.onPath('/rest/v1/rides', (req) => {
      const driver = (param(req, 'driver_id') ?? '').replace('eq.', '');
      const yesterday = req.path.includes('completed_at=lt.');
      const row = (fare: number, commission: number) => ({ id: driver === PROFILE_A ? 'ra' : 'rb', status: 'completed', final_fare_cup: fare, estimated_fare_cup: fare, tip_amount: 0,
        completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: commission }] });
      const rows = driver === PROFILE_A && !yesterday ? [row(3000, 450)]
        : driver === PROFILE_B && bHasRides ? [yesterday ? row(2000, 300) : row(4000, 450)]
        : [];
      return late(driver === PROFILE_A, () => restRowsResponse(req, rows));
    });
    useAuthStore.setState({ sessionUserId: undefined, sessionGeneration: 0 });
    useAuthStore.getState().setUser(A as never);
    await backend.signIn(A);
    useDriverStore.setState({
      profile: { id: PROFILE_A, user_id: A.id, status: 'approved', is_online: false } as never,
      isOnline: false, isProfileLoaded: true,
    } as never);
    useLastRideStore.getState().setLast({ driverId: PROFILE_A, rideId: 'ra', netCup: 2550 });
  });
  afterEach(() => vi.restoreAllMocks());

  // A's last ride is today's ride: 3,000 − 450 (m3 B3: the row as the server has it decides).
  const plusA = () => tr('home.last_ride_earning', { ...D, amount: formatCUP(2550) });

  it('from the switch to B, nothing of A; then B\'s balance', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(summary()).toContain(formatCUP(7350)));
    await waitFor(() => expect(summary()).toContain(formatCUP(2550)));
    expect(screenText()).toContain(plusA());

    // useAuth claims B's session; B's user and profile have not loaded yet.
    await act(async () => { useAuthStore.setState({ sessionUserId: B.id, sessionGeneration: 1 }); });
    expect(summary()).not.toContain(formatCUP(7350));
    expect(summary()).not.toContain(formatCUP(2550));
    expect(screenText()).not.toContain(plusA());

    // B's user and profile arrive: B's balance shows, still nothing of A.
    await act(async () => {
      useAuthStore.getState().setUser(B as never);
      useDriverStore.setState({ profile: { id: PROFILE_B, user_id: B.id, status: 'approved', is_online: false } as never } as never);
    });
    await waitFor(() => expect(summary()).toContain(formatCUP(4210)));
    expect(summary()).not.toContain(formatCUP(7350));
    expect(summary()).not.toContain(formatCUP(2550));
    expect(screenText()).not.toContain(plusA());
  });

  it('A\'s answers still on their way when the session changes never show for B', async () => {
    holdA = true;
    await renderScreen(HomeScreen);
    await waitFor(() => expect(heldA.length).toBeGreaterThan(0));
    await act(async () => { useAuthStore.setState({ sessionUserId: B.id, sessionGeneration: 1 }); });
    await act(async () => {
      useAuthStore.getState().setUser(B as never);
      useDriverStore.setState({ profile: { id: PROFILE_B, user_id: B.id, status: 'approved', is_online: false } as never } as never);
    });
    await waitFor(() => expect(summary()).toContain(formatCUP(4210)));
    // Now A's held reads answer.
    await act(async () => { heldA.splice(0).forEach((r) => r()); await new Promise((r) => setTimeout(r, 20)); });
    expect(summary()).toContain(formatCUP(4210));
    expect(summary()).not.toContain(formatCUP(7350));
    expect(summary()).not.toContain(formatCUP(2550));
  });

  // m3 B2: B has earned today (4,000 − 450) and yesterday (2,000 − 300). A's reads, held across the
  // switch, answer last: B's figures and counts stay.
  it('m3 B2: A\'s late answers never wipe B\'s today and yesterday', async () => {
    holdA = true;
    bHasRides = true;
    await renderScreen(HomeScreen);
    await waitFor(() => expect(heldA.length).toBeGreaterThan(0));
    await act(async () => { useAuthStore.setState({ sessionUserId: B.id, sessionGeneration: 1 }); });
    await act(async () => {
      useAuthStore.getState().setUser(B as never);
      useDriverStore.setState({ profile: { id: PROFILE_B, user_id: B.id, status: 'approved', is_online: false } as never } as never);
    });
    const today = () => `${formatCUP(3550)}1 viaje`;
    const recap = () => tr('home.yesterday_recap', { ...D, amount: formatCUP(1700), trips: 1 });
    await waitFor(() => expect(summary()).toContain(today()));
    await waitFor(() => expect(screenText()).toContain(recap()));
    await act(async () => { heldA.splice(0).forEach((r) => r()); await new Promise((r) => setTimeout(r, 50)); });
    expect(summary()).toContain(today());
    expect(screenText()).toContain(recap());
  });
});
