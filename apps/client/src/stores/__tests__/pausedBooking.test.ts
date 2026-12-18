import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TG-10 review v5, B1: the rider pauses a second booking on its confirmation, opens their own ride
// and that ride completes. The completion belongs to that ride: the paused booking keeps its vehicle
// and its prices, and resuming it shows a confirmation that can still be booked.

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
import type { FareEstimate, Ride, ServiceTypeSlug } from '@tricigo/types';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3599 };
const HOTEL_NACIONAL = { latitude: 23.1375, longitude: -82.3964 };
const OWN_ID = '11111111-1111-4111-8111-111111111111';

const INITIAL_STATE = useRideStore.getState();
const store = () => useRideStore.getState();
const fare = (slug: ServiceTypeSlug, cup: number) => ({ service_type: slug, estimated_fare_cup: cup }) as FareEstimate;

function ownRide(status: Ride['status']): Ride {
  return {
    id: OWN_ID, customer_id: 'rider', status, service_type: 'triciclo_basico', driver_id: 'driver',
    pickup_location: CAPITOLIO, dropoff_location: HOTEL_NACIONAL, dropoff_address: 'Destino propio',
    estimated_fare_cup: 1250, payment_method: 'cash', ride_mode: 'passenger',
    created_at: '2026-12-13T11:40:00.000Z', updated_at: '2026-12-13T11:55:00.000Z',
  } as Ride;
}

/** The own ride is on its way; a Moto booking for someone else waits on its confirmation. */
function pauseMotoBookingAndOpenOwnRide(flags: { guestRidesEnabled: boolean; trackingRideSlots: boolean }) {
  useRideStore.setState(flags);
  const own = ownRide('in_progress');
  store().replaceActiveRides({ [own.id]: own });
  store().setPickup('Capitolio', CAPITOLIO);
  store().setDropoff('Hotel Nacional', HOTEL_NACIONAL);
  store().setServiceType('moto_standard');
  const moto = fare('moto_standard', 2200);
  const now = Date.now();
  useRideStore.setState({
    allFareEstimates: { triciclo_basico: fare('triciclo_basico', 1250), moto_standard: moto },
    farePricedAt: { triciclo_basico: now, moto_standard: now },
    fareEstimate: moto,
    fareEstimatedAt: now,
  });
  store().setFlowStep('reviewing');
  expect(store().bookingStep).toBe('reviewing');
  store().selectRide(own.id);
  expect(store().flowStep).toBe('active');
  return own;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-13T12:00:00Z') });
  useRideStore.setState(INITIAL_STATE, true);
});
afterEach(() => vi.useRealTimers());

describe.each([
  { name: 'new bookings on', guestRidesEnabled: true, trackingRideSlots: false },
  { name: 'new bookings off, two rides followed', guestRidesEnabled: false, trackingRideSlots: true },
])('a paused booking when the ride on screen completes ($name)', (flags) => {
  it('keeps the booking\'s vehicle and prices, and resumes on a usable confirmation', () => {
    const own = pauseMotoBookingAndOpenOwnRide(flags);

    expect(store().updateRideFromRealtime({ ...ownRide('completed'), updated_at: '2026-12-13T11:59:00.000Z' })).toBe(true);
    expect(store().flowStep).toBe('completed');
    expect(store().pendingReviewsById[own.id]?.status).toBe('completed');
    expect(store().draft.serviceType).toBe('moto_standard');
    expect(store().fareEstimate?.estimated_fare_cup).toBe(2200);
    expect(store().allFareEstimates?.moto_standard?.estimated_fare_cup).toBe(2200);

    store().resumeBooking();
    expect(store().flowStep).toBe('reviewing');
    expect(store().activeRide).toBeNull();
    expect(store().draft.dropoff?.address).toBe('Hotel Nacional');
    expect(store().fareEstimate?.service_type).toBe('moto_standard');
  });

  it('closing the rating of that ride goes back to the same confirmation', () => {
    const own = pauseMotoBookingAndOpenOwnRide(flags);
    store().updateRideFromRealtime({ ...ownRide('completed'), updated_at: '2026-12-13T11:59:00.000Z' });

    store().dismissRide(own.id);
    expect(store().flowStep).toBe('reviewing');
    expect(store().activeRide).toBeNull();
    expect(store().draft.serviceType).toBe('moto_standard');
    expect(store().fareEstimate?.estimated_fare_cup).toBe(2200);
  });
});

describe('a completed ride with no booking paused', () => {
  it('still puts the vehicle back to Triciclo and drops the prices of that trip', () => {
    useRideStore.setState({ guestRidesEnabled: true });
    store().setServiceType('moto_standard');
    useRideStore.setState({ fareEstimate: fare('moto_standard', 2200), fareEstimatedAt: Date.now() });
    store().setActiveRide(ownRide('in_progress'));
    store().setFlowStep('active');
    expect(store().bookingStep).toBeNull();

    store().updateRideFromRealtime({ ...ownRide('completed'), updated_at: '2026-12-13T11:59:00.000Z' });
    expect(store().flowStep).toBe('completed');
    expect(store().draft.serviceType).toBe('triciclo_basico');
    expect(store().fareEstimate).toBeNull();
  });
});

describe('resuming a confirmation that has no price any more', () => {
  it('goes back to the trip form, which prices it again, instead of an empty confirmation', () => {
    const own = pauseMotoBookingAndOpenOwnRide({ guestRidesEnabled: true, trackingRideSlots: false });
    store().clearFares();
    expect(store().fareEstimate).toBeNull();

    store().resumeBooking();
    expect(store().flowStep).toBe('selecting');
    expect(store().bookingStep).toBe('selecting');
    expect(store().draft.dropoff?.address).toBe('Hotel Nacional');
    expect(store().activeRidesById[own.id]).toBeDefined();
  });

  it('and so does dismissing the last ride on screen', () => {
    const own = pauseMotoBookingAndOpenOwnRide({ guestRidesEnabled: true, trackingRideSlots: false });
    store().clearFares();

    store().dismissRide(own.id);
    expect(store().flowStep).toBe('selecting');
    expect(store().draft.dropoff?.address).toBe('Hotel Nacional');
  });
});
