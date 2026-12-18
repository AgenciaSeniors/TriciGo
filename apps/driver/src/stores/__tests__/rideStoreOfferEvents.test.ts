import { describe, it, expect, vi, beforeEach } from 'vitest';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const track = vi.fn();
vi.mock('@tricigo/api', () => ({ trackValidationEvent: (...a: unknown[]) => track(...a) }));
vi.mock('@tricigo/api/serverClock', () => ({ serverNowMs: () => NOW }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('react-native', () => ({ AppState: { currentState: 'background' } }));
vi.mock('@tricigo/utils', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { useDriverRideStore } from '../ride.store';
import type { Ride } from '@tricigo/types';

const ride = (expiresInS: number, id = 'r1') =>
  ({ id, offer_expires_at: new Date(NOW + expiresInS * 1000).toISOString() }) as unknown as Ride;

const received = () => track.mock.calls.filter((c) => c[0] === 'driver_ride_offer_received');

beforeEach(() => {
  track.mockReset();
  useDriverRideStore.setState({ incomingRequests: [], dismissedRequests: {} });
});

describe('addRequest reports a received offer once', () => {
  it('reports a new offer with its source and the app state', () => {
    useDriverRideStore.getState().addRequest(ride(60), 'realtime');
    expect(received()).toEqual([
      ['driver_ride_offer_received', { source: 'realtime', app_state: 'background', seconds_left: 60 }, 'r1'],
    ]);
  });
  it('does not report the same offer heard again by the poll', () => {
    useDriverRideStore.getState().addRequest(ride(60), 'realtime');
    useDriverRideStore.getState().addRequest(ride(60), 'poll');
    expect(received()).toHaveLength(1);
  });
  it('does not report a live copy refreshed in place', () => {
    useDriverRideStore.getState().addRequest(ride(20));
    useDriverRideStore.getState().addRequest(ride(120));
    expect(received()).toHaveLength(1);
  });
  it('does not report a ride the driver dismissed', () => {
    useDriverRideStore.getState().dismissRequest('r1');
    useDriverRideStore.getState().addRequest(ride(60));
    expect(received()).toHaveLength(0);
  });
  it('defaults the source to poll', () => {
    useDriverRideStore.getState().addRequest(ride(60, 'r2'));
    expect(received()[0]![1]).toMatchObject({ source: 'poll' });
  });

  it('reports a dismissed ride again when its fare went up', () => {
    useDriverRideStore.getState().addRequest({ ...ride(60), estimated_fare_cup: 2900 });
    useDriverRideStore.getState().dismissRequest('r1');
    expect(useDriverRideStore.getState().dismissedRequests).toEqual({ r1: 2900 });
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);

    useDriverRideStore.getState().addRequest({ ...ride(120), estimated_fare_cup: 3190 }, 'realtime');
    expect(useDriverRideStore.getState().incomingRequests).toMatchObject([
      { id: 'r1', estimated_fare_cup: 3190 },
    ]);
    expect(received()).toHaveLength(2);
    expect(received()[1]![1]).toMatchObject({ source: 'realtime' });
    useDriverRideStore.getState().addRequest({ ...ride(120), estimated_fare_cup: 3190 }, 'poll');
    expect(received()).toHaveLength(2);
  });

  it('does not add or report a dismissed ride again at the same fare', () => {
    useDriverRideStore.getState().addRequest({ ...ride(60), estimated_fare_cup: 2900 });
    useDriverRideStore.getState().dismissRequest('r1');
    useDriverRideStore.getState().addRequest({ ...ride(120), estimated_fare_cup: 2900 }, 'realtime');
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    expect(received()).toHaveLength(1);
  });

  it('adds the raised offer after realtime removes the expired copy', () => {
    useDriverRideStore.getState().addRequest({ ...ride(60), estimated_fare_cup: 2900 });
    useDriverRideStore.getState().removeRequest('r1');
    useDriverRideStore.getState().addRequest({ ...ride(120), estimated_fare_cup: 3190 }, 'realtime');
    expect(useDriverRideStore.getState().incomingRequests).toMatchObject([
      { id: 'r1', estimated_fare_cup: 3190 },
    ]);
    expect(received()).toHaveLength(2);
  });

  it('keeps only the 50 most recent dismissals, including the latest fare', () => {
    for (let i = 0; i < 51; i++) {
      useDriverRideStore.getState().addRequest({ ...ride(60, `r${i}`), estimated_fare_cup: 2900 });
      useDriverRideStore.getState().dismissRequest(`r${i}`);
    }
    useDriverRideStore.getState().addRequest({ ...ride(120), estimated_fare_cup: 3190 });
    useDriverRideStore.getState().dismissRequest('r1');
    const dismissals = useDriverRideStore.getState().dismissedRequests;
    expect(Object.keys(dismissals)).toHaveLength(50);
    expect(dismissals).not.toHaveProperty('r0');
    expect(Object.keys(dismissals)[0]).toBe('r1');
    expect(dismissals.r1).toBe(3190);
  });
});
