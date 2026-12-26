import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

// Codex, tenth review: a pickup confirmed for one ride passed for the one chosen for the next. It is good for one
// ride, so what counts is that the ride is there, not the way it ends.
describe('a pickup the rider chose is good for one ride', () => {
  type Ride = NonNullable<Parameters<ReturnType<typeof store>['setActiveRide']>[0]>;
  const ride = (id: string) => ({ id, status: 'searching', payment_method: 'cash', pickup_location: CAPITOLIO, dropoff_location: HOTEL_NACIONAL }) as unknown as Ride;
  const choose = () => store().setPickup('Prado', CAPITOLIO);
  afterEach(() => { useRideStore.setState({ trackingRideSlots: false }); });

  it.each([['one ride at a time', false], ['several', true]])('spent with its ride on screen and no booking on hold: %s', (_, trackingRideSlots) => {
    useRideStore.setState({ trackingRideSlots });
    choose();
    store().setActiveRide(ride('r1'));
    expect(pickup()).toEqual({ address: 'Prado', location: CAPITOLIO, automatic: true });
    store().setActiveRide(null);
    choose(); // the next one
    expect(pickup()?.automatic).toBeUndefined();
  });

  it('a booking on hold keeps its own while other rides come and go', () => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    store().notePickupRequest('refused');
    store().replaceActiveRides({ r1: ride('r1') });
    store().selectRide('r1');
    store().dismissRide('r1');
    expect(store().bookingStep).toBe('selecting');
    expect(pickup()?.automatic).toBeUndefined();
  });

  it.each<[string, () => void]>([
    ['in the list', () => store().replaceActiveRides({ r1: ride('r1') })],
    ['on screen', () => store().setActiveRide(ride('r1'))],
  ])('the answer got lost, and the ride shows up %s later: spent, also with the booking on hold', (_where, showUp) => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    store().notePickupRequest('r1');
    store().setEndpointAddress('pickup', 'Prado e/ Dragones y San José');
    expect(pickup()?.automatic).toBeUndefined();
    showUp();
    expect(store().bookingStep).toBe('selecting');
    expect(pickup()?.automatic).toBe(true);
  });

  it('nor does "Cambiar a Moto" hide it from the booking it leaves for later', () => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    store().notePickupRequest('r1');
    store().startMotoReplacement({ ...ride('deportiva'), pickup_address: 'Neptuno', dropoff_address: 'Hotel Nacional' } as Ride);
    store().replaceActiveRides({ other: ride('other') });
    expect(store().motoReplacement?.pausedBooking?.draft.pickup?.automatic).toBeUndefined();
    store().replaceActiveRides({ r1: ride('r1') });
    expect(pickup()).toMatchObject({ address: 'Neptuno' });
    expect(pickup()?.automatic).toBeUndefined();
    store().finishMotoReplacement();
    expect(pickup()).toMatchObject({ address: 'Prado', automatic: true });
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
