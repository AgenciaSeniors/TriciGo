import { beforeEach, describe, expect, it, vi } from 'vitest';

// TG-486: who pays the booking. A company pays only the ride it was chosen for, and the rider's own
// way of paying comes back as it was.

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

const INITIAL_STATE = useRideStore.getState();
const store = () => useRideStore.getState();
const payer = () => [store().draft.corporateAccount?.id ?? null, store().draft.paymentMethod];
const HOSTAL = { id: 'hostal', name: 'Hostal Vista' };
const TALLER = { id: 'taller', name: 'Taller Sol' };

beforeEach(() => { useRideStore.setState(INITIAL_STATE, true); });

describe('who pays the booking', () => {
  it('the rider\'s way of paying comes back, through any number of companies', () => {
    store().setPaymentMethod('mixed');
    store().setCorporateAccount(HOSTAL);
    store().setCorporateAccount(TALLER);
    expect(payer()).toEqual(['taller', 'corporate']);
    store().setCorporateAccount(null);
    expect(payer()).toEqual([null, 'mixed']);
  });

  it('the default of Settings that loads late is for the rider, not for the ride the company pays', () => {
    store().setCorporateAccount(HOSTAL);
    store().applyDefaultPaymentMethod('tricicoin');
    expect(payer()).toEqual(['hostal', 'corporate']);
    store().setCorporateAccount(null);
    expect(payer()).toEqual([null, 'tricicoin']);
  });

  it('choosing how the rider pays makes the ride theirs', () => {
    store().setCorporateAccount(HOSTAL);
    store().setPaymentMethod('cash');
    expect(payer()).toEqual([null, 'cash']);
  });

  it.each([
    ['another trip started from the home', () => store().resetServiceSelection()],
    ['the booking closed', () => store().resetDraft()],
    ['the ride finished, or another account', () => store().resetAll()],
  ])('%s starts paid by the rider', (_name, start) => {
    store().applyDefaultPaymentMethod('tricicoin');
    store().setCorporateAccount(HOSTAL);
    start();
    expect(payer()).toEqual([null, 'tricicoin']);
  });

  it('what was said about one company goes with it, and that it books on its own page stays known', () => {
    store().setCorporateAccount(HOSTAL);
    store().setCorporateRefusal({ accountId: 'hostal', code: 'CORPORATE_PILOT_ONLY', fareCup: 1250 });
    store().setCorporateAccount(TALLER);
    expect(store().corporateRefusal).toBeNull();
    // "Listo" and a cancel reset the store too: the company was asked again on every ride.
    store().resetAll();
    expect(store().corporatePilotIds).toEqual(['hostal']);
  });
});
