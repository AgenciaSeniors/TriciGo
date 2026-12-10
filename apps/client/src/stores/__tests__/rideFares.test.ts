import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TG-79, cross-review R1 and R2: a price belongs to one trip (pickup, stops,
// destination) and one vehicle. Nothing it was not computed for may request it.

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

import { isSelectedFarePending, useRideStore } from '@/stores/ride.store';
import type { FareEstimate, Ride, ServiceTypeSlug } from '@tricigo/types';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3599 };
const HOTEL_NACIONAL = { latitude: 23.1375, longitude: -82.3964 };
const COPPELIA = { latitude: 23.1391, longitude: -82.3822 };

const INITIAL_STATE = useRideStore.getState();
const store = () => useRideStore.getState();
const fare = (slug: ServiceTypeSlug, cup: number) => ({ service_type: slug, estimated_fare_cup: cup }) as FareEstimate;

/** A trip with a stop, Triciclo and Moto priced, Auto on its way. */
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-10T12:00:00Z') });
  useRideStore.setState(INITIAL_STATE, true);
  store().setPickup('Capitolio', CAPITOLIO);
  store().setDropoff('Hotel Nacional', HOTEL_NACIONAL);
  store().addWaypoint();
  store().updateWaypoint(0, 'Coppelia', COPPELIA);
  const triciclo = fare('triciclo_basico', 1250);
  const now = Date.now();
  useRideStore.setState({
    pendingFares: ['auto_standard'],
    allFareEstimates: { triciclo_basico: triciclo, moto_standard: fare('moto_standard', 580) },
    farePricedAt: { triciclo_basico: now, moto_standard: now },
    fareEstimate: triciclo,
    fareEstimatedAt: now,
  });
});
afterEach(() => vi.useRealTimers());

function expectNoFares() {
  expect(store()).toMatchObject({ fareEstimate: null, fareEstimatedAt: null, allFareEstimates: null, pendingFares: [] });
  // Choosing a vehicle does not bring a price back either.
  store().setServiceType('moto_standard');
  expect(store()).toMatchObject({ fareEstimate: null, fareEstimatedAt: null });
}

describe('a price does not outlive its trip', () => {
  const COPPELIA_2 = { ...COPPELIA, latitude: COPPELIA.latitude + 0.01 };
  it.each<[string, () => void]>([
    ['another pickup', () => store().setPickup('Coppelia', COPPELIA)],
    ['another destination', () => store().setDropoff('Coppelia', COPPELIA)],
    ['pickup and destination swapped', () => store().swapPickupDropoff()],
    ['a stop moved', () => store().updateWaypoint(0, 'Coppelia', COPPELIA_2)],
    ['a stop removed', () => store().removeWaypoint(0)],
    ['another hour, for a ride booked for later (TG-90)', () => store().setScheduledAt(new Date('2026-12-11T01:00:00Z'))],
    ['another service from the home screen', () => store().resetServiceSelection()],
    ['the trip discarded', () => store().resetDraft()],
    ['everything reset', () => store().resetAll()],
  ])('%s', (_name, change) => {
    change();
    expectNoFares();
  });

  it.each(['completed', 'canceled'] as const)('the ride %s', (status) => {
    store().setActiveRide({ id: 'r1', status: 'in_progress' } as Ride);
    store().updateRideFromRealtime({ id: 'r1', status } as Ride);
    expectNoFares();
  });

  it('stays when the trip is the same: the address of the same point, its notes, a stop without a place', () => {
    store().setPickup('Paseo del Prado, Centro Habana', CAPITOLIO, 'puerta 2');
    store().setDropoff('Calle O esq. 21, Vedado', { ...HOTEL_NACIONAL });
    store().addWaypoint();
    store().removeWaypoint(1);
    expect(store().fareEstimate?.estimated_fare_cup).toBe(1250);
    expect(store().allFareEstimates).toHaveProperty('moto_standard');
    expect(store().pendingFares).toEqual(['auto_standard']);
  });
});

describe('a price belongs to its vehicle', () => {
  it('a vehicle without a price does not keep the one of the previous vehicle', () => {
    store().setServiceType('auto_standard');
    expect(store()).toMatchObject({ fareEstimate: null, fareEstimatedAt: null });
    expect(isSelectedFarePending(store())).toBe(true);

    store().setFare('auto_standard', fare('auto_standard', 1450));
    expect(store().fareEstimate?.estimated_fare_cup).toBe(1450);
  });

  it('a delivery has the price of its vehicle, or none', () => {
    store().setServiceType('mensajeria');
    expect(store().fareEstimate?.estimated_fare_cup).toBe(580);
    store().setDeliveryField('deliveryVehicleType', 'auto');
    expect(store().fareEstimate).toBeNull();
  });

  it('choosing a vehicle does not make its price newer', () => {
    const pricedAt = Date.now();
    vi.advanceTimersByTime(4 * 60_000);
    store().setServiceType('moto_standard');
    expect(store().fareEstimatedAt).toBe(pricedAt);
    store().setServiceType('triciclo_basico');
    expect(store().fareEstimatedAt).toBe(pricedAt);
  });

  it('a dropped price is not the selected one any more', () => {
    store().dropFares(['moto_standard']);
    expect(store().fareEstimate?.estimated_fare_cup).toBe(1250);
    store().dropFares(['triciclo_basico']);
    expect(store()).toMatchObject({ fareEstimate: null, fareEstimatedAt: null, allFareEstimates: {} });
  });
});
