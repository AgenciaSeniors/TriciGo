// TG-334: on shift, a driver the system took offline is checked with the server when
// TriciGo answers again. NetInfo passes by `null` on every check it makes: read as "the
// internet is back", it asked the server every 5 seconds while there was none.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { useDriverStore } from '@/stores/driver.store';
import { useSystemOfflineRecovery } from '../useSystemOfflineRecovery';

const network = vi.hoisted(() => ({ listeners: new Set<(state: unknown) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    fetch: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
    refresh: vi.fn(async () => {}),
    configure: vi.fn(),
    addEventListener: vi.fn((heard: (state: unknown) => void) => {
      network.listeners.add(heard);
      return () => network.listeners.delete(heard);
    }),
  },
}));
// Its task manager is a native module.
vi.mock('@/services/locationBackgroundTask', () => ({ LOCATION_TASK: 'location' }));

const tell = (isInternetReachable: boolean | null) => act(async () => {
  network.listeners.forEach((heard) => heard({ isConnected: true, isInternetReachable }));
  await new Promise((done) => { setTimeout(done, 0); });
});

let reads = 0;
beforeEach(() => {
  reads = 0;
  installFakeSupabase().onPath('/rest/v1/driver_profiles', (req) => {
    reads += 1;
    return restRowsResponse(req, [{ is_online: true, auto_offline_at: null }]);
  });
  act(() => useDriverStore.setState({ isOnline: true }));
});
afterEach(() => act(() => useDriverStore.setState({ isOnline: false })));

function OnShift() {
  useSystemOfflineRecovery('driver-1');
  return null;
}

it('asks the server once the internet is back, not on every check', async () => {
  await renderScreen(OnShift);
  await tell(false);
  for (let i = 0; i < 5; i++) {
    await tell(null);
    await tell(false);
  }
  expect(reads).toBe(0);
  await tell(null);
  await tell(true);
  expect(reads).toBe(1);
});
