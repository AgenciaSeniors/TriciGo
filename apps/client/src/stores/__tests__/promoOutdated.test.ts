import { beforeEach, describe, expect, it, vi } from 'vitest';

// A promo code's result says which fare it was computed for. While the fare on screen is another one,
// the code is checked again and nothing is requested with that discount (QA R5-08, TG-355).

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

import { isPromoOutdated, promoDiscountOf, useRideStore } from '@/stores/ride.store';

type Fare = NonNullable<ReturnType<typeof useRideStore.getState>['fareEstimate']>;
const store = () => useRideStore.getState();
const price = (estimated_fare_cup: number, stops_surcharge_cup = 0) =>
  store().setFare(store().draft.serviceType, { estimated_fare_cup, stops_surcharge_cup } as Fare);
const applied = (fareCup: number, valid = true) =>
  store().setPromoResult({ valid, discountAmount: valid ? Math.floor(fareCup / 10) : 0, fareCup });

beforeEach(() => store().resetAll());

describe('a promo result and the fare it was computed for', () => {
  it('is current while the fare is the same, however many times it was priced', () => {
    price(2000);
    applied(2000);
    price(2000);
    expect(isPromoOutdated(store())).toBe(false);
  });

  it('is outdated once the fare is another one', () => {
    price(2000);
    applied(2000);
    price(2400);
    expect(isPromoOutdated(store())).toBe(true);
  });

  it('so is a refused code, and one that was asked for before there was a price', () => {
    price(2400);
    applied(2000, false);
    expect(isPromoOutdated(store())).toBe(true);
    applied(0, false);
    expect(isPromoOutdated(store())).toBe(true);
  });

  it('reads the fare the server discounts: without what the stops add', () => {
    price(2500, 500);
    applied(2000);
    expect(isPromoOutdated(store())).toBe(false);
  });

  it('is outdated on the same fare too when the rider was away from the price', () => {
    price(2000);
    applied(2000);
    store().setPromoResult({ ...store().promoResult!, recheck: true });
    expect(isPromoOutdated(store())).toBe(true);
    // Checked again.
    applied(2000);
    expect(isPromoOutdated(store())).toBe(false);
  });

  it('takes its discount off the fare it was computed for, and off no other', () => {
    price(1250);
    applied(1250);
    expect(promoDiscountOf(store())).toBe(125);
    price(500);
    expect(promoDiscountOf(store())).toBe(0);
    applied(500);
    expect(promoDiscountOf(store())).toBe(50);
    store().clearFares();
    expect(promoDiscountOf(store())).toBe(0);
    price(500);
    applied(500, false);
    expect(promoDiscountOf(store())).toBe(0);
  });

  // Codex, third review: the same fare, and 125 were still taken off while the code was asked about.
  it('takes nothing off while it is checked again, on the same fare too', () => {
    price(1250);
    applied(1250);
    store().setPromoResult({ ...store().promoResult!, recheck: true });
    expect(promoDiscountOf(store())).toBe(0);
    applied(1250);
    expect(promoDiscountOf(store())).toBe(125);
  });

  it('there is nothing to check without a result, or without a price', () => {
    price(2000);
    expect(isPromoOutdated(store())).toBe(false);
    applied(1000);
    store().clearFares();
    expect(isPromoOutdated(store())).toBe(false);
  });
});
