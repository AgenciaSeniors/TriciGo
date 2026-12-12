import { describe, it, expect, beforeEach, vi } from 'vitest';

// TG-36 (00725): a delivery keeps its vehicle's price. When the airport minimum
// lifted the passenger quote of a vehicle, picking that vehicle for a delivery
// must show the copy without the minimum: the server leaves deliveries out of
// the zone and rejects a short one quoted at the minimum (fare_above_ceiling).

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
vi.mock('@tricigo/utils', async () => {
  const fare = await vi.importActual<typeof import('@tricigo/utils')>('@tricigo/utils');
  return {
    logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
    deliveryVehicleToSlug: (v: string) => (v === 'auto' ? 'auto_standard' : v),
    estimateForRideMode: fare.estimateForRideMode,
  };
});

import { useRideStore } from '@/stores/ride.store';
import type { FareEstimate } from '@tricigo/types';

const INITIAL_STATE = useRideStore.getState();
const store = () => useRideStore.getState();

const deliveryCopy = { service_type: 'auto_standard', estimated_fare_cup: 3500 } as FareEstimate;
const airportQuote = {
  service_type: 'auto_standard',
  estimated_fare_cup: 24500,
  zone_min_fare_cup: 24500,
  pricing_zone_name: 'Aeropuerto José Martí',
  delivery_estimate: deliveryCopy,
} as FareEstimate;

beforeEach(() => {
  useRideStore.setState(INITIAL_STATE, true);
  store().setFare('auto_standard', airportQuote);
});

describe('delivery from the airport', () => {
  it('a passenger Auto keeps the airport minimum', () => {
    store().setServiceType('auto_standard');
    expect(store().fareEstimate).toBe(airportQuote);
  });

  it('a delivery in Auto takes the vehicle price when the vehicle is picked', () => {
    store().setServiceType('mensajeria');
    store().setDeliveryField('deliveryVehicleType', 'auto');
    expect(store().fareEstimate).toBe(deliveryCopy);
  });

  it('a price that arrives with the delivery already chosen is the vehicle price too', () => {
    store().clearFares();
    store().setServiceType('mensajeria');
    store().setDeliveryField('deliveryVehicleType', 'auto');
    expect(store().fareEstimate).toBeNull();
    store().setFare('auto_standard', airportQuote);
    expect(store().fareEstimate).toBe(deliveryCopy);
    // The passenger card of the same vehicle keeps the minimum.
    expect(store().allFareEstimates!.auto_standard).toBe(airportQuote);
  });

  it('a delivery in Auto takes the vehicle price when mensajería is picked after the vehicle', () => {
    store().setDeliveryField('deliveryVehicleType', 'auto');
    store().setServiceType('mensajeria');
    expect(store().fareEstimate).toBe(deliveryCopy);
  });
});
