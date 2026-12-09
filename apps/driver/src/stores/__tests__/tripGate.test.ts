import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@tricigo/api', () => ({ trackValidationEvent: vi.fn() }));
vi.mock('@tricigo/api/serverClock', () => ({ serverNowMs: () => Date.now() }));
vi.mock('expo-notifications', () => ({ scheduleNotificationAsync: vi.fn(() => Promise.resolve()) }));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' } }));
vi.mock('@tricigo/utils', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { useDriverRideStore } from '../ride.store';
import type { Ride, RideStatus } from '@tricigo/types';

const DRIVER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const X = '11111111-1111-4111-8111-111111111111';
const Y = '22222222-2222-4222-8222-222222222222';

function ride(id: string, status: RideStatus, version: number, driverId: string | null = DRIVER): Ride {
  return { id, status, version, driver_id: driverId } as unknown as Ride;
}

const store = () => useDriverRideStore.getState();

beforeEach(() => {
  store().reset();
  useDriverRideStore.setState({ lastActiveVersion: 0, applySeq: 0 });
});

describe('the trip gate (TG-96): one ride is ordered by its own version', () => {
  it('applies a newer snapshot of the ride on screen, keeps an equal one, drops an older one', () => {
    store().setActiveTrip(ride(X, 'accepted', 50));
    expect(store().applyServerTrip(ride(X, 'driver_en_route', 51), store().tripTicket())).toBe('applied');
    expect(store().applyServerTrip(ride(X, 'driver_en_route', 51), store().tripTicket())).toBe('current');
    expect(store().applyServerTrip(ride(X, 'accepted', 50), store().tripTicket())).toBe('stale');
    expect(store().activeTrip?.status).toBe('driver_en_route');
  });

  it('applies a later state of the ride on screen even when it is no longer active', () => {
    store().setActiveTrip(ride(X, 'arrived_at_destination', 50));
    expect(store().applyServerTrip(ride(X, 'completed', 60), store().tripTicket())).toBe('applied');
    expect(store().applyServerTrip(ride(X, 'disputed', 80), store().tripTicket())).toBe('applied');
  });

  it('drops any answer of a request that left before the app took the trip off the screen', () => {
    store().setActiveTrip(ride(X, 'accepted', 50));
    const ticket = store().tripTicket();
    store().reset();
    expect(store().applyServerTrip(ride(X, 'driver_en_route', 51), ticket)).toBe('stale');
    expect(store().activeTrip).toBeNull();
  });
});

describe('the trip gate (TG-96): two rides are ordered only while each was active for this driver', () => {
  it('a later write of a finished ride does not keep the next ride off the screen', () => {
    // X was active up to version 50 and completed at 60. Support assigned Y at 70. The rider then
    // opened a dispute on X (80), and the summary of X took it. The next sync answers Y.
    store().setActiveTrip(ride(X, 'in_progress', 50));
    store().applyServerTrip(ride(X, 'completed', 60), store().tripTicket());
    store().applyServerTrip(ride(X, 'disputed', 80), store().tripTicket());

    expect(store().applyServerTrip(ride(Y, 'accepted', 70), store().tripTicket())).toBe('applied');
    expect(store().activeTrip?.id).toBe(Y);
  });

  it('also after the summary of that ride is closed', () => {
    store().setActiveTrip(ride(X, 'in_progress', 50));
    store().applyServerTrip(ride(X, 'completed', 60), store().tripTicket());
    store().applyServerTrip(ride(X, 'disputed', 80), store().tripTicket());
    store().setActiveTrip(null);

    expect(store().applyServerTrip(ride(Y, 'accepted', 70), store().tripTicket())).toBe('applied');
  });

  it('drops an active snapshot of another ride that is older than the active ride on screen', () => {
    // The round 5 accept case: a late read-back of A (active at 10) while support's ride B (20) is on screen.
    store().setActiveTrip(ride(Y, 'accepted', 20));
    expect(store().applyServerTrip(ride(X, 'accepted', 10), store().tripTicket())).toBe('stale');
    expect(store().activeTrip?.id).toBe(Y);
  });

  it('never puts a finished ride, or one that is not this driver\'s, over another ride', () => {
    store().setActiveTrip(ride(Y, 'accepted', 20));
    expect(store().applyServerTrip(ride(X, 'canceled', 90), store().tripTicket())).toBe('stale');
    expect(store().applyServerTrip(ride(X, 'completed', 91), store().tripTicket())).toBe('stale');
    expect(store().applyServerTrip(ride(X, 'searching', 92, null), store().tripTicket())).toBe('stale');
    expect(store().activeTrip?.id).toBe(Y);
  });

  it('takes the ride the server gave back to this driver after it was cleared (00686)', () => {
    store().setActiveTrip(ride(X, 'accepted', 50));
    store().setActiveTrip(null);
    expect(store().applyServerTrip(ride(X, 'accepted', 75), store().tripTicket())).toBe('applied');
  });

  it('a snapshot without a version (server without 00731) is applied, only for the epoch', () => {
    store().setActiveTrip(ride(Y, 'accepted', 20));
    const legacy = { id: X, status: 'accepted', driver_id: DRIVER } as unknown as Ride;
    expect(store().applyServerTrip(legacy, store().tripTicket())).toBe('applied');
  });
});

describe('an empty answer is news only if nothing reached the screen while it travelled', () => {
  it('is not news after an apply, even one that did not raise any version mark', () => {
    store().setActiveTrip(ride(X, 'in_progress', 50));
    store().applyServerTrip(ride(X, 'completed', 60), store().tripTicket());
    store().applyServerTrip(ride(X, 'disputed', 80), store().tripTicket());
    const ticket = store().tripTicket();
    store().applyServerTrip(ride(Y, 'accepted', 70), store().tripTicket());
    expect(store().isFreshEmptyAnswer(ticket)).toBe(false);
  });

  it('is news when nothing changed', () => {
    store().setActiveTrip(ride(X, 'in_progress', 50));
    const ticket = store().tripTicket();
    expect(store().isFreshEmptyAnswer(ticket)).toBe(true);
  });
});
