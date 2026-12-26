import { beforeEach, describe, expect, it, vi } from 'vitest';

// The booking sheet is built again when the map closes, and its new price drops the discount: the code
// that was applied is checked again by itself and nothing is requested meanwhile (TG-355).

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

import { promoToCheckAgain, useRideStore } from '@/stores/ride.store';

type Fare = NonNullable<ReturnType<typeof useRideStore.getState>['fareEstimate']>;
const store = () => useRideStore.getState();
const again = () => promoToCheckAgain(store());
const price = (estimated_fare_cup: number, stops_surcharge_cup = 0) =>
  store().setFare(store().draft.serviceType, { estimated_fare_cup, stops_surcharge_cup } as Fare);
const answer = (fareCup: number, valid = true) => {
  store().setPromoResult({ valid, discountAmount: valid ? Math.floor(fareCup / 10) : 0, fareCup });
  store().setPromoAutoCheck(store().promoEntry.id, valid);
};

beforeEach(() => {
  store().resetAll();
  store().setPromoCode('AMIGO10');
});

/** The map closes, and the sheet that is built again asks for its price. */
const closeMap = () => { store().keepPromoOverMap(); store().dropPromoDiscount(); };

describe('a code that has to be checked again', () => {
  it('is the one that was applied before the map, until there is an answer about it', () => {
    price(2000);
    answer(2000);
    expect(again()).toBe(false);
    closeMap();
    expect(again()).toBe(true);
    answer(2000);
    expect(again()).toBe(false);
  });

  it('is not one that another vehicle or another payment took away: it waits for a tap', () => {
    price(2000);
    answer(2000);
    closeMap();
    store().dropPromoDiscount(true);
    expect(again()).toBe(false);
    price(2400);
    expect(again()).toBe(false);
  });

  it('waits for the price of the new point', () => {
    price(2000);
    answer(2000);
    store().clearFares();
    closeMap();
    expect(again()).toBe(false);
    price(2400);
    expect(again()).toBe(true);
  });

  it('the map opened and closed again before the answer changes nothing', () => {
    price(2000);
    answer(2000);
    closeMap();
    closeMap();
    expect(again()).toBe(true);
  });

  it('is never one nobody accepted, a refused one, one that could not be checked, or another code', () => {
    price(2000);
    closeMap();
    expect(again()).toBe(false);
    answer(2000, false);
    closeMap();
    expect(again()).toBe(false);

    store().setPromoCode('AMIGO20');
    answer(2000);
    closeMap();
    store().failPromoAutoCheck(store().promoEntry.id);
    expect(again()).toBe(false);

    store().setPromoCode('AMIGO30');
    answer(2000);
    closeMap();
    store().setPromoCode('AMIGO3');
    expect(again()).toBe(false);
  });

  // The rider pays by another price there, and taps "Aplicar" (TG-106).
  it('is not the one another vehicle took the discount from', () => {
    price(2000);
    answer(2000);
    store().dropPromoDiscount();
    price(2400);
    expect(again()).toBe(false);
  });
});
