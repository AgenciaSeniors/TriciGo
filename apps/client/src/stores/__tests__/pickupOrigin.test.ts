import { beforeEach, describe, expect, it, vi } from 'vitest';

// TG-355: the pickup remembers whether the app wrote it from a GPS reading or the rider chose it, and
// what the phone measures later never changes it.

vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('expo-notifications', () => ({
  scheduleNotificationAsync: vi.fn(async () => 'id'),
  cancelScheduledNotificationAsync: vi.fn(async () => undefined),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => undefined),
    removeItem: vi.fn(async () => undefined),
  },
}));

import { useRideStore } from '@/stores/ride.store';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3599 };
const HOTEL_NACIONAL = { latitude: 23.1375, longitude: -82.3964 };
const store = () => useRideStore.getState();
const pickup = () => store().draft.pickup;

beforeEach(() => store().resetAll());

describe('where the pickup comes from', () => {
  it('is marked when the app writes it, and not when the rider chooses it', () => {
    store().setAutomaticPickup('Prado', CAPITOLIO);
    expect(pickup()).toEqual({ address: 'Prado', location: CAPITOLIO, automatic: true });
    // The same point, confirmed on the map.
    store().setPickup('Prado', CAPITOLIO);
    expect(pickup()).toEqual({ address: 'Prado', location: CAPITOLIO });
  });

  it('"Cambiar a Moto" marks it when the app wrote the one of the ride, whatever the booking on screen says', () => {
    const ride = {
      id: 'r1', status: 'canceled', payment_method: 'cash', requester_rides_along: true,
      pickup_location: CAPITOLIO, pickup_address: 'Prado', dropoff_location: HOTEL_NACIONAL, dropoff_address: 'Hotel Nacional',
    } as unknown as Parameters<ReturnType<typeof store>['startMotoReplacement']>[0];
    store().startMotoReplacement(ride, [], true);
    expect(pickup()?.automatic).toBe(true);

    // Another booking, of the same point, is not the one the ride came from.
    store().resetAll();
    store().setAutomaticPickup('Prado', CAPITOLIO);
    store().startMotoReplacement(ride);
    expect(pickup()).toMatchObject({ address: 'Prado', location: CAPITOLIO });
    expect(pickup()?.automatic).toBeUndefined();
  });

  it('stays marked when only its street or its note changes', () => {
    store().setAutomaticPickup('23.1352, -82.3599', CAPITOLIO);
    store().setEndpointAddress('pickup', 'Prado e/ Dragones y San José');
    store().setPickupNotes('Portón verde');
    expect(pickup()).toMatchObject({ address: 'Prado e/ Dragones y San José', notes: 'Portón verde', automatic: true });
  });

  it('travels with the point when the two are swapped', () => {
    store().setAutomaticPickup('Prado', CAPITOLIO);
    store().setDropoff('Hotel Nacional', HOTEL_NACIONAL);
    store().swapPickupDropoff();
    expect(pickup()?.automatic).toBeUndefined();
    store().swapPickupDropoff();
    expect(pickup()).toMatchObject({ location: CAPITOLIO, automatic: true });
  });
});

describe('the latest position', () => {
  it('keeps the newest measurement and never touches the pickup', () => {
    store().setAutomaticPickup('Prado', CAPITOLIO);
    const newest = { ...HOTEL_NACIONAL, askedAt: 90_000 };
    store().noteLatestPosition(newest);
    store().noteLatestPosition({ ...CAPITOLIO, askedAt: 30_000 });
    store().noteLatestPosition(null);
    expect(store().latestPosition).toEqual(newest);
    expect(pickup()?.location).toEqual(CAPITOLIO);
  });

  it.each(['resetAll', 'forgetLatestPosition'] as const)('is forgotten with %s: the account, or a time the app was away', (forget) => {
    store().noteLatestPosition({ ...CAPITOLIO, askedAt: 1 });
    store()[forget]();
    expect(store().latestPosition).toBeNull();
  });
});
