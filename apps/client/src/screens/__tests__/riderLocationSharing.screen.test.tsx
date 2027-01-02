// ============================================================
// TG-355 (Codex, 13th review, B1): the rider's own ride shares their position with its driver while
// they book another one for a guest. That position said they had walked 222 m, nobody told
// "Solicitar", and the guest's request went on with the pickup of before.
// ============================================================
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const watch = vi.hoisted(() => ({ tell: null as null | ((fix: unknown) => void) }));
vi.mock('expo-location', async (original) => ({
  ...(await original<object>()),
  watchPositionAsync: vi.fn(async (_: unknown, tell: (fix: unknown) => void) => { watch.tell = tell; return { remove: () => undefined }; }),
}));

import { getSupabaseClient } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useRiderLocationSharing } from '@/hooks/useRiderLocationSharing';

const RIDER = '11111111-1111-4111-8111-111111111111';
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
function Sharing() { useRiderLocationSharing(); return null; }

afterEach(() => { vi.restoreAllMocks(); useRideStore.getState().resetAll(); });

describe('the position shared with the driver of a ride', () => {
  it.each([
    ['222 m away, what the app knew is not sure any more', 23.1372, false],
    ['at the same place, it stays', 23.1353, true],
  ])('%s', async (_, latitude, stays) => {
    installFakeSupabase();
    const send = vi.fn();
    vi.spyOn(getSupabaseClient().realtime, 'setAuth').mockResolvedValue(undefined as never);
    vi.spyOn(getSupabaseClient(), 'channel').mockReturnValue({ subscribe: vi.fn(), send, unsubscribe: vi.fn() } as never);
    useAuthStore.setState({ user: { id: RIDER } as never });
    useRideStore.setState({ flowStep: 'active', activeRide: { id: 'ride-1', customer_id: RIDER, status: 'accepted' } as never });
    await renderScreen(Sharing);
    await waitFor(() => expect(watch.tell).not.toBeNull());
    // Known a moment ago; the phone does not answer again during the test.
    const known = { ...CAPITOLIO, askedAt: performance.now() };
    useRideStore.setState({ latestPosition: known });
    const forget = vi.spyOn(useRideStore.getState(), 'forgetLatestPosition');
    await act(async () => { watch.tell!({ coords: { latitude, longitude: CAPITOLIO.longitude, accuracy: 20 }, timestamp: Date.now() }); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(forget).toHaveBeenCalledTimes(stays ? 0 : 1);
  });
});
