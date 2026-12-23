import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, emptyRestResponse } from '@tricigo/screen-test/fakeSupabase';

const network = vi.hoisted(() => ({ listeners: new Set<(state: { isConnected: boolean; isInternetReachable: boolean }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn((fn) => { network.listeners.add(fn); return () => network.listeners.delete(fn); }), fetch: vi.fn(async () => ({ isConnected: true })),
} }));

vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));

import { TripActionFeedback } from '@/components/trip/TripActionFeedback';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { __resetPendingTripStep } from '@/services/pendingTripStep';
import { __forgetPendingRideCloses } from '@/services/pendingRideClose';

const DRIVER = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';

beforeEach(async () => {
  __forgetPendingRideCloses();
  await __resetPendingTripStep();
  await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  useDriverStore.setState({ profile: { id: DRIVER, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true });
  useAuthStore.setState({ user: { id: USER, full_name: 'QA Driver', role: 'driver' } as never, isInitialized: true });
});

describe('trip action feedback on an idle Home', () => {
  // Review pr1539-tg113-v3 R1: with no trip and no saved step, undefined === undefined showed
  // "Paso pendiente" on the driver's Home.
  it('shows no pending step and no empty alert when there is no trip and nothing saved', async () => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    const view = await renderScreen(TripActionFeedback);
    expect(screenText()).not.toContain('Paso pendiente');
    expect(screenText()).not.toContain('Guardando');
    expect(view.container.querySelectorAll('[role="alert"]')).toHaveLength(0);
  });
});
