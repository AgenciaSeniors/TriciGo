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
  // As a fresh app: the store's own initial values.
  const { lastActiveVersion, applySeq } = useDriverRideStore.getInitialState();
  useDriverRideStore.setState({ lastActiveVersion, applySeq });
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

  it('loads an active ride nothing has written since 00731 (version 0) on a fresh app', () => {
    expect(store().applyServerTrip(ride(X, 'accepted', 0), store().tripTicket())).toBe('applied');
  });

  it('the same trip comes back with the version it had after the app cleared it', () => {
    // Signed out and in again in the middle of the trip, or one empty answer: nothing wrote the ride.
    store().setActiveTrip(ride(X, 'in_progress', 50));
    store().reset();
    expect(store().applyServerTrip(ride(X, 'in_progress', 50), store().tripTicket())).toBe('applied');
    store().setActiveTrip(null);
    expect(store().applyServerTrip(ride(X, 'in_progress', 50), store().tripTicket())).toBe('applied');
  });

  it('another driver who signs in on the same phone starts with no mark', () => {
    const OTHER_DRIVER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    store().setActiveTrip(ride(X, 'in_progress', 500));
    store().reset();
    expect(store().applyServerTrip(ride(Y, 'accepted', 400, OTHER_DRIVER), store().tripTicket())).toBe('applied');
    expect(store().activeTrip?.id).toBe(Y);
  });
});

describe('an answer that is not the whole row (the step\'s own answer) gives way to the row', () => {
  const partial = { partial: true };

  it('the full row of the same version replaces it, once', () => {
    store().setActiveTrip(ride(X, 'driver_en_route', 50));
    store().applyServerTrip(ride(X, 'arrived_at_pickup', 51), store().tripTicket(), partial);
    const row = { ...ride(X, 'arrived_at_pickup', 51), driver_arrived_at: '2026-12-09T20:00:00Z' } as Ride;
    expect(store().applyServerTrip(row, store().tripTicket())).toBe('applied');
    expect(store().activeTrip?.driver_arrived_at).toBe('2026-12-09T20:00:00Z');
    expect(store().applyServerTrip(row, store().tripTicket())).toBe('current');
  });

  it('it never replaces the full row of its own version, and older rows stay out', () => {
    store().setActiveTrip(ride(X, 'driver_en_route', 50));
    const ticket = store().tripTicket();
    const row = { ...ride(X, 'arrived_at_pickup', 51), driver_arrived_at: '2026-12-09T20:00:00Z' } as Ride;
    store().applyServerTrip(row, store().tripTicket());
    expect(store().applyServerTrip(ride(X, 'arrived_at_pickup', 51), ticket, partial)).toBe('current');
    expect(store().activeTrip?.driver_arrived_at).toBe('2026-12-09T20:00:00Z');

    store().applyServerTrip(ride(X, 'in_progress', 52), store().tripTicket(), partial);
    expect(store().applyServerTrip(row, store().tripTicket())).toBe('stale');
  });

  it('it only speaks of the ride on screen: it never brings another one, whatever its version', () => {
    store().setActiveTrip(ride(Y, 'accepted', 20));
    expect(store().applyServerTrip(ride(X, 'arrived_at_pickup', 90), store().tripTicket(), partial)).toBe('stale');
    expect(store().activeTrip?.id).toBe(Y);
    store().setActiveTrip(null);
    expect(store().applyServerTrip(ride(X, 'arrived_at_pickup', 91), store().tripTicket(), partial)).toBe('stale');
    expect(store().activeTrip).toBeNull();
  });

  it('merging local fields keeps it partial', () => {
    store().setActiveTrip(ride(X, 'arrived_at_destination', 50));
    store().applyServerTrip(ride(X, 'completed', 51), store().tripTicket(), partial);
    store().updateActiveTrip({ ...store().activeTrip!, tip_amount: 100 } as Ride);
    expect(store().applyServerTrip(ride(X, 'completed', 51), store().tripTicket())).toBe('applied');
  });
});

describe('a server without 00731: no version on one side', () => {
  const legacy = (id: string, status: RideStatus) => ({ id, status, driver_id: DRIVER } as unknown as Ride);

  it('an answer that travelled while the screen moved on does not move it back', () => {
    store().setActiveTrip(legacy(X, 'driver_en_route'));
    const ticket = store().tripTicket();
    store().applyServerTrip(legacy(X, 'arrived_at_pickup'), store().tripTicket(), { partial: true });
    expect(store().applyServerTrip(legacy(X, 'driver_en_route'), ticket)).toBe('stale');
    expect(store().activeTrip?.status).toBe('arrived_at_pickup');

    const beforeEnd = store().tripTicket();
    store().applyServerTrip(legacy(X, 'completed'), store().tripTicket(), { partial: true });
    expect(store().applyServerTrip(legacy(X, 'arrived_at_pickup'), beforeEnd)).toBe('stale');
  });

  it('an answer of a request that left after the last change is taken, also backwards (00686)', () => {
    store().setActiveTrip(legacy(X, 'driver_en_route'));
    expect(store().applyServerTrip(legacy(X, 'accepted'), store().tripTicket())).toBe('applied');
  });

  it('the same rule when only one side has a version', () => {
    store().setActiveTrip(ride(X, 'driver_en_route', 50));
    const ticket = store().tripTicket();
    store().applyServerTrip(legacy(X, 'arrived_at_pickup'), store().tripTicket(), { partial: true });
    expect(store().applyServerTrip(ride(X, 'driver_en_route', 50), ticket)).toBe('stale');
    expect(store().applyServerTrip(ride(X, 'arrived_at_pickup', 51), store().tripTicket())).toBe('applied');
  });

  it('another ride is taken when nothing else reached the screen while its answer travelled', () => {
    store().setActiveTrip(legacy(Y, 'accepted'));
    expect(store().applyServerTrip(legacy(X, 'accepted'), store().tripTicket())).toBe('applied');
  });

  it('a late answer about another ride does not replace the one that came on screen meanwhile', () => {
    store().setActiveTrip(legacy(X, 'driver_en_route'));
    const ticket = store().tripTicket();
    store().applyServerTrip(legacy(Y, 'accepted'), store().tripTicket());
    expect(store().applyServerTrip(legacy(X, 'arrived_at_pickup'), ticket)).toBe('stale');
    // Also when only the late one has a version: the ride on screen has none to compare.
    expect(store().applyServerTrip(ride(X, 'arrived_at_pickup', 51), ticket)).toBe('stale');
    expect(store().activeTrip?.id).toBe(Y);
  });

  it('a finished ride, or one that is not this driver\'s, never replaces another', () => {
    store().setActiveTrip(legacy(Y, 'accepted'));
    expect(store().applyServerTrip(legacy(X, 'completed'), store().tripTicket())).toBe('stale');
    expect(store().applyServerTrip({ ...legacy(X, 'searching'), driver_id: null } as Ride, store().tripTicket())).toBe('stale');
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

describe('the arrival wait leaves with the trip (TG-160)', () => {
  it('reset clears the wait for the passenger', () => {
    useDriverRideStore.getState().setArrivalWait({ rideId: 'r1', target: 'destination', requestId: 'q', answer: 'pending', rejectionId: null });
    useDriverRideStore.getState().reset();
    expect(useDriverRideStore.getState().arrivalWait).toBeNull();
  });
});
