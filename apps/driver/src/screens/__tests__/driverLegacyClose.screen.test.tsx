import { expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { flush } from '@tricigo/screen-test/dom';

vi.mock('@react-native-community/netinfo', () => ({ default: { configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => vi.fn()) } }));
vi.mock('posthog-react-native', () => ({ PostHogProvider: () => null, usePostHog: () => null }));
vi.mock('@/hooks/useAuth', () => ({ useAuthInit: vi.fn() }));
vi.mock('@/hooks/useNotifications', () => ({ useNotificationSetup: vi.fn() }));

it('the actual driver provider intercepts a legacy completion before shared queue startup can replay it', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/', () => json({ final_fare_cup: 2600 }));
  await AsyncStorage.setItem('@tricigo/offline-queue', JSON.stringify([{
    id: 'legacy-provider', action: 'ride.complete', params: [{
      driverId: '22222222-2222-4222-8222-222222222222', rideId: '33333333-3333-4333-8333-333333333333',
      actualDistanceM: 2500, actualDurationS: 600,
    }], timestamp: 1, retries: 0,
  }]));
  await import('@/providers/app-providers');
  for (let i = 0; i < 10; i++) await flush();
  expect(backend.requests.filter((r) => r.path.includes('complete_ride_and_pay'))).toHaveLength(0);
  expect(await AsyncStorage.getItem('@tricigo/pending-ride-close:22222222-2222-4222-8222-222222222222')).toContain('legacy:legacy-provider');
});
