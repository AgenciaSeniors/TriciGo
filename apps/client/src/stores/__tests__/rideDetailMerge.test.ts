import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride, RideWithDriver } from '@tricigo/types';

// TG-170: the store keeps the last good fields of a group the server could not read, only for the
// same (ride, driver, vehicle) key, and replaces everything else.
vi.mock('expo-notifications', () => ({ cancelScheduledNotificationAsync: vi.fn(async () => undefined) }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined),
  },
}));

import { useRideStore } from '../ride.store';

const initial = useRideStore.getState();
const store = () => useRideStore.getState();
const AT = '2026-12-18T10:00:00Z';

function ride(over: Partial<Ride> = {}): Ride {
  return {
    id: 'ride-1', customer_id: 'rider-1', driver_id: 'driver-1', vehicle_id: 'veh-1',
    status: 'accepted', updated_at: AT, version: 5, ...over,
  } as unknown as Ride;
}

type Detail = RideWithDriver & { detail_unresolved?: string[] };
function detail(over: Partial<Detail> = {}, base: Ride = ride()): Detail {
  return {
    ...base,
    driver_user_id: 'u-1', driver_name: 'Carlos H.', driver_avatar_url: 'a.png', driver_rating: 4.8,
    driver_phone: null, driver_masked_phone: null, driver_total_rides: 10,
    vehicle_make: 'Lada', vehicle_model: '2107', vehicle_color: 'Blanco', vehicle_plate: 'A222222',
    vehicle_photo_url: null, vehicle_year: 1990, vehicle_type: null,
    ...over,
  } as Detail;
}
const NO_VEHICLE = {
  vehicle_make: null, vehicle_model: null, vehicle_color: null, vehicle_plate: null,
  vehicle_photo_url: null, vehicle_year: null,
};
const NO_PROFILE = { driver_name: null, driver_avatar_url: null };

beforeEach(() => {
  useRideStore.setState(initial, true);
  useRideStore.setState({ activeRide: ride(), flowStep: 'active' });
});

describe('setRideWithDriver merge (TG-170)', () => {
  it('keeps the plate when only the vehicle read failed, for the same key', () => {
    store().setRideWithDriver(detail());
    store().setRideWithDriver(detail({ ...NO_VEHICLE, detail_unresolved: ['vehicle'] }));
    expect(store().rideWithDriver?.vehicle_plate).toBe('A222222');
    expect(store().rideWithDriver?.driver_name).toBe('Carlos H.');
  });

  it('keeps the phone to call the driver when only that read failed', () => {
    store().setRideWithDriver(detail({ driver_phone: '+5351111111', driver_masked_phone: '+53 *** 1111' }));
    store().setRideWithDriver(detail({ detail_unresolved: ['contact'] }));
    expect(store().rideWithDriver).toMatchObject({ driver_phone: '+5351111111', driver_masked_phone: '+53 *** 1111' });
    // The server says that there is none any more.
    store().setRideWithDriver(detail());
    expect(store().rideWithDriver?.driver_phone).toBeNull();
  });

  it('complementary partial successes add up', () => {
    store().setRideWithDriver(detail({ ...NO_PROFILE, detail_unresolved: ['profile'] }));
    store().setRideWithDriver(detail({ ...NO_VEHICLE, detail_unresolved: ['vehicle'] }));
    const shown = store().rideWithDriver as Detail;
    expect(shown.driver_name).toBe('Carlos H.');
    expect(shown.vehicle_plate).toBe('A222222');
    expect(shown.detail_unresolved).toEqual(['vehicle']);
  });

  it('a successful read with a legitimate null replaces the older value', () => {
    store().setRideWithDriver(detail());
    store().setRideWithDriver(detail({ driver_avatar_url: null }));
    expect(store().rideWithDriver?.driver_avatar_url).toBeNull();
  });

  it('never merges across a different driver', () => {
    store().setRideWithDriver(detail());
    useRideStore.setState({ activeRide: ride({ driver_id: 'driver-2', updated_at: '2026-12-18T10:01:00Z', version: 6 }) });
    store().setRideWithDriver(detail({ ...NO_VEHICLE, ...NO_PROFILE, detail_unresolved: ['vehicle', 'profile'] },
      ride({ driver_id: 'driver-2', updated_at: '2026-12-18T10:01:00Z', version: 6 })));
    expect(store().rideWithDriver?.vehicle_plate).toBeNull();
    expect(store().rideWithDriver?.driver_name).toBeNull();
  });

  it('a same-driver change of vehicle to explicit null clears the old plate at once', () => {
    store().setRideWithDriver(detail());
    const changed = ride({ vehicle_id: null, updated_at: '2026-12-18T10:01:00Z', version: 6 });
    store().updateRideFromRealtime(changed);
    const shown = store().rideWithDriver;
    expect(shown?.driver_name).toBe('Carlos H.');
    expect(shown?.vehicle_plate).toBeNull();
    expect(shown?.vehicle_make).toBeNull();
    // A late answer about the old vehicle cannot put it back.
    store().setRideWithDriver(detail());
    expect(store().rideWithDriver?.vehicle_plate).toBeNull();
  });

  it('a same-driver change to another vehicle clears the old plate and waits for the new one', () => {
    store().setRideWithDriver(detail());
    store().updateRideFromRealtime(ride({ vehicle_id: 'veh-2', updated_at: '2026-12-18T10:01:00Z', version: 6 }));
    expect(store().rideWithDriver?.vehicle_plate).toBeNull();
    expect((store().rideWithDriver as Detail).detail_unresolved).toEqual(['vehicle']);
  });
});
