// @vitest-environment jsdom
// ============================================================
// TriciGo driver — swiping the app away from recents must not end the shift
//
// When the driver swipes the app away, Android destroys MainActivity and React unmounts the screen,
// but the JS runtime and the location foreground service can keep running. Until 2026-11-22 the
// hook's unmount cleanup called stopBgLocationTracking() unconditionally. Measured on a Samsung
// that day: 0.02 s after onHostDestroy the app unregistered 'tricigo-driver-location-bg', the
// process dropped to cached-empty, Samsung froze it 2 minutes later, no more heartbeats went out,
// and the cron set the driver offline. The stop also deleted the persisted shift context, so a
// keepalive push that woke the app answered `no_shift` and never sent a heartbeat.
//
// The unmount now stops tracking only when the shift is over: logged out, or no longer online.
// ============================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const startBgLocationTracking = vi.fn(async () => undefined);
const stopBgLocationTracking = vi.fn(async () => undefined);
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: (...a: unknown[]) => startBgLocationTracking(...(a as [])),
  stopBgLocationTracking: (...a: unknown[]) => stopBgLocationTracking(...(a as [])),
}));

// Every native module is mocked with a factory so the real React Native runtime is never loaded.
vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  AppState: { currentState: 'active', addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

vi.mock('expo-location', () => ({
  // Denied keeps the mount on its shortest path: the unmount cleanup does not depend on it.
  getForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getBackgroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  requestBackgroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getLastKnownPositionAsync: vi.fn(async () => null),
  getCurrentPositionAsync: vi.fn(async () => null),
  watchPositionAsync: vi.fn(async () => ({ remove: vi.fn() })),
  Accuracy: { Lowest: 1, BestForNavigation: 6 },
}));

vi.mock('@tricigo/api', () => ({
  driverService: {
    sendHeartbeat: vi.fn(async () => undefined),
    updateDriverPosition: vi.fn(async () => undefined),
  },
  locationService: { bulkRecordRideLocations: vi.fn(async () => undefined) },
  getOnlineStatus: vi.fn(() => true),
}));

vi.mock('@tricigo/utils', () => ({
  smoothHeading: vi.fn((heading: number) => heading),
  mapLogger: { gps: vi.fn() },
}));

vi.mock('@/services/locationBuffer', () => ({
  initLocationBuffer: vi.fn(async () => undefined),
  bufferLocation: vi.fn(async () => undefined),
  flushBuffer: vi.fn(async () => []),
  newClientEventId: vi.fn(() => 'event-id'),
}));

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()) },
}));

vi.mock('@/stores/location.store', () => ({
  useLocationStore: { getState: () => ({ setLocation: vi.fn(), heading: null }) },
}));

import { useAuthStore } from '@/stores/auth.store';
import type { User } from '@tricigo/types';
import { useDriverLocationTracking } from '../useDriverLocation';

const DRIVER_ID = 'driver-profile-1';

interface ProbeProps {
  driverId: string | null;
  isOnline: boolean;
}

function Probe({ driverId, isOnline }: ProbeProps) {
  useDriverLocationTracking(driverId, isOnline, null);
  return null;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

async function mount(props: ProbeProps) {
  const container = document.createElement('div');
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(Probe, props));
  });
}

async function rerender(props: ProbeProps) {
  await act(async () => {
    root!.render(createElement(Probe, props));
  });
}

async function unmount() {
  await act(async () => {
    root!.unmount();
  });
  root = null;
}

describe('useDriverLocationTracking unmount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().setUser({ id: 'user-1' } as User);
  });

  it('keeps tracking when the screen unmounts mid-shift (app swiped from recents)', async () => {
    await mount({ driverId: DRIVER_ID, isOnline: true });
    await unmount();

    expect(stopBgLocationTracking).not.toHaveBeenCalled();
  });

  it('stops tracking when the screen unmounts after a sign-out', async () => {
    await mount({ driverId: DRIVER_ID, isOnline: true });
    // SIGNED_OUT resets the auth store before the navigator leaves the screen, so the screen can
    // unmount still holding the last on-shift props.
    useAuthStore.getState().reset();
    await unmount();

    expect(stopBgLocationTracking).toHaveBeenCalledTimes(1);
  });

  it('stops tracking when the screen unmounts with no driver', async () => {
    await mount({ driverId: null, isOnline: true });
    await unmount();

    expect(stopBgLocationTracking).toHaveBeenCalledTimes(1);
  });

  it('stops tracking when the screen unmounts with the driver off shift', async () => {
    await mount({ driverId: DRIVER_ID, isOnline: false });
    await unmount();

    expect(stopBgLocationTracking).toHaveBeenCalledTimes(1);
  });

  it('still stops tracking when the driver goes offline while the screen is mounted', async () => {
    await mount({ driverId: DRIVER_ID, isOnline: true });
    await rerender({ driverId: DRIVER_ID, isOnline: false });

    expect(stopBgLocationTracking).toHaveBeenCalledTimes(1);
    await unmount();
  });
});
