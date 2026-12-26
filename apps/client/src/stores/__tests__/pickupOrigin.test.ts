import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TG-355: a point proves the booking in which the rider chose it. Later positions never change it.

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

const chosen = () => pickup()?.chosenFor === store().draft.bookingId;
type Ride = NonNullable<Parameters<ReturnType<typeof store>['setActiveRide']>[0]>;
const ride = (id: string) => ({ id, status: 'searching', payment_method: 'cash',
  pickup_address: 'Prado', pickup_location: CAPITOLIO, dropoff_location: HOTEL_NACIONAL, dropoff_address: 'Hotel Nacional',
}) as unknown as Ride;
const choose = () => store().setPickup('Prado', CAPITOLIO);
afterEach(() => { useRideStore.setState({ trackingRideSlots: false }); });

describe('where the pickup comes from', () => {
  it('only a choice or confirmation carries proof of this booking', () => {
    store().setAutomaticPickup('Prado', CAPITOLIO);
    expect(pickup()).toEqual({ address: 'Prado', location: CAPITOLIO });
    choose();
    expect(pickup()).toEqual({ address: 'Prado', location: CAPITOLIO, chosenFor: store().draft.bookingId });
  });

  it('"Cambiar a Moto" needs proof from its ride, whatever the booking on screen says', () => {
    choose();
    store().startMotoReplacement(ride('r1'));
    expect(chosen()).toBe(false);
    store().resetAll();
    store().setAutomaticPickup('Prado', CAPITOLIO);
    store().startMotoReplacement(ride('r1'), [], true);
    expect(chosen()).toBe(true);
  });

  it.each([false, true])('keeps its choice when only its street or note changes: %s', (choosePickup) => {
    store().setAutomaticPickup('23.1352, -82.3599', CAPITOLIO);
    if (choosePickup) choose();
    const original = pickup()?.chosenFor;
    store().setEndpointAddress('pickup', 'Prado e/ Dragones y San José');
    store().setPickupNotes('Portón verde');
    expect(pickup()).toMatchObject({ address: 'Prado e/ Dragones y San José', notes: 'Portón verde' });
    expect(pickup()?.chosenFor).toBe(original);
    expect(chosen()).toBe(choosePickup);
  });

  it('the proof travels with both points when they are swapped', () => {
    store().setAutomaticPickup('Prado', CAPITOLIO);
    store().setDropoff('Hotel Nacional', HOTEL_NACIONAL);
    store().swapPickupDropoff();
    expect(chosen()).toBe(true);
    store().swapPickupDropoff();
    expect(chosen()).toBe(false);
    expect(pickup()?.location).toEqual(CAPITOLIO);
  });
});

describe('a choice is good for one booking', () => {
  it.each([['one ride at a time', false], ['several', true]])('spent before its ride exists: %s', (_, trackingRideSlots) => {
    useRideStore.setState({ trackingRideSlots });
    choose();
    store().setDropoff('Hotel Nacional', HOTEL_NACIONAL);
    const original = store().draft.bookingId;
    store().spendBooking();
    expect(store().draft.bookingId).not.toBe(original);
    expect(chosen()).toBe(false);
    store().swapPickupDropoff();
    expect(chosen()).toBe(false);
    store().setActiveRide(ride('r1'));
    store().setActiveRide(null);
    choose();
    expect(chosen()).toBe(true);
  });

  it('a definitive rejection restores both choices, even after swapping them', () => {
    choose();
    store().setDropoff('Hotel Nacional', HOTEL_NACIONAL);
    const original = store().draft.bookingId;
    const spent = store().spendBooking();
    store().swapPickupDropoff();
    store().restoreBooking(spent, original);
    expect(chosen()).toBe(true);
    store().swapPickupDropoff();
    expect(chosen()).toBe(true);
  });

  it('a late rejection never restores a different booking', () => {
    choose();
    const original = store().draft.bookingId;
    const spent = store().spendBooking();
    store().resetDraft();
    const next = store().draft.bookingId;
    expect(next).not.toBe(original);
    expect(next).not.toBe(spent);
    store().restoreBooking(spent, original);
    expect(store().draft.bookingId).toBe(next);
  });

  it('a definitive rejection keeps a choice made while the request was in flight too', () => {
    choose();
    const original = store().draft.bookingId;
    const spent = store().spendBooking();
    store().setPickup('Hotel Nacional', HOTEL_NACIONAL);
    store().setDropoff('Prado', CAPITOLIO);
    store().restoreBooking(spent, original);
    expect(pickup()?.location).toEqual(HOTEL_NACIONAL);
    expect(chosen()).toBe(true);
    store().swapPickupDropoff();
    expect(chosen()).toBe(true);
  });

  it('a booking on hold keeps its own while other rides come and go', () => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    const original = store().draft.bookingId;
    store().replaceActiveRides({ r1: ride('r1') });
    store().selectRide('r1');
    store().dismissRide('r1');
    expect(store().bookingStep).toBe('selecting');
    expect(store().draft.bookingId).toBe(original);
    expect(chosen()).toBe(true);
  });

  it('a recovered request consumes its own paused booking, leaving the replacement chosen', () => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    const original = store().draft.bookingId;
    store().startMotoReplacement(ride('deportiva'), [], true);
    const replacement = store().draft.bookingId;
    const spent = store().spendBooking(original);
    expect(store().draft.bookingId).toBe(replacement);
    expect(chosen()).toBe(true);
    expect(store().motoReplacement?.pausedBooking?.draft.bookingId).toBe(spent);
    store().finishMotoReplacement();
    expect(chosen()).toBe(false);
  });

  it.each<[string, () => void]>([
    ['in the list', () => store().replaceActiveRides({ r1: ride('r1') })],
    ['on screen', () => store().setActiveRide(ride('r1'))],
  ])('a lost answer stays spent when its ride shows up %s', (_where, showUp) => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    store().spendBooking();
    store().setEndpointAddress('pickup', 'Prado e/ Dragones y San José');
    expect(chosen()).toBe(false);
    showUp();
    expect(store().bookingStep).toBe('selecting');
    expect(chosen()).toBe(false);
  });

  it.each([false, true])('a paused booking carries its id and can receive its own rejection: %s', (refused) => {
    useRideStore.setState({ trackingRideSlots: true });
    store().setFlowStep('selecting');
    choose();
    const original = store().draft.bookingId;
    const spent = store().spendBooking();
    store().startMotoReplacement({ ...ride('deportiva'), pickup_address: 'Neptuno' }, [], true);
    const replacement = store().draft.bookingId;
    expect(replacement).not.toBe(spent);
    if (refused) store().restoreBooking(spent, original);
    expect(store().motoReplacement?.pausedBooking?.draft.bookingId).toBe(refused ? original : spent);
    store().replaceActiveRides({ r1: ride('r1') });
    expect(pickup()).toMatchObject({ address: 'Neptuno' });
    expect(store().draft.bookingId).toBe(replacement);
    expect(chosen()).toBe(true);
    store().finishMotoReplacement();
    expect(pickup()).toMatchObject({ address: 'Prado' });
    expect(store().draft.bookingId).toBe(refused ? original : spent);
    expect(chosen()).toBe(refused);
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
