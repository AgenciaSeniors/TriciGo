// TG-106: the pure rules behind the booking sheet.

import { beforeEach, describe, expect, it, vi } from 'vitest';

// The unit project runs in node: an in-memory AsyncStorage.
const memory = vi.hoisted(() => new Map<string, string>());
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => memory.get(k) ?? null,
    setItem: async (k: string, v: string) => { memory.set(k, v); },
    clear: async () => { memory.clear(); },
  },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { decideDefaultService, defaultSelectionState, fitsPassengers, pickDefaultService, SERVICE_SEATS } from '../defaultService';
import { tabBarHidden } from '../tabBar';
import { MAP_PICKUP_SIZE } from '@tricigo/utils';
import { maxSharedOccupied, shareRideDiscount } from '../shareRide';
import { bookingMapPadding, deliverySheetMaxHeight, keyboardSheetMaxHeight, MAP_BAND_MIN, OVER_SHEET, tripPinReach } from '../mapPadding';
import { lastServiceKey, readLastService, rememberLastService } from '@/services/lastService';

describe('pickDefaultService', () => {
  const prices = { moto_standard: 1787, triciclo_basico: 3242, auto_standard: 2900, auto_confort: 3770, moto_deportiva: 1587, mensajeria: 1000 };

  it('with no history, the cheapest vehicle with a seat: Moto, never Moto Deportiva or Envío', () => {
    expect(pickDefaultService({ prices, lastUsed: null, passengers: 1 })).toBe('moto_standard');
  });

  it('the last vehicle used, when it has a price and seats', () => {
    expect(pickDefaultService({ prices, lastUsed: 'auto_confort', passengers: 1 })).toBe('auto_confort');
    expect(pickDefaultService({ prices, lastUsed: 'triciclo_basico', passengers: 3 })).toBe('triciclo_basico');
  });

  it('the cheapest with seats for everyone: two people do not get a moto', () => {
    expect(pickDefaultService({ prices, lastUsed: null, passengers: 2 })).toBe('auto_standard');
    expect(pickDefaultService({ prices, lastUsed: 'moto_standard', passengers: 2 })).toBe('auto_standard');
    expect(pickDefaultService({ prices, lastUsed: null, passengers: 4 })).toBe('auto_standard');
    expect(pickDefaultService({ prices, lastUsed: null, passengers: 5 })).toBeNull();
  });

  it('a last vehicle without a price for this trip falls back to the cheapest', () => {
    expect(pickDefaultService({ prices: { ...prices, auto_confort: undefined }, lastUsed: 'auto_confort', passengers: 1 })).toBe('moto_standard');
    expect(pickDefaultService({ prices: { ...prices, auto_confort: 0 }, lastUsed: 'auto_confort', passengers: 1 })).toBe('moto_standard');
  });

  it('never remembers Moto Deportiva or a delivery as the last vehicle', () => {
    expect(pickDefaultService({ prices, lastUsed: 'moto_deportiva', passengers: 1 })).toBe('moto_standard');
    expect(pickDefaultService({ prices, lastUsed: 'mensajeria', passengers: 1 })).toBe('moto_standard');
  });

  it('nothing priced yet: no choice', () => {
    expect(pickDefaultService({ prices: {}, lastUsed: 'triciclo_basico', passengers: 1 })).toBeNull();
  });

  it('a tie keeps the first of moto, triciclo, auto, confort', () => {
    expect(pickDefaultService({ prices: { triciclo_basico: 1250, auto_standard: 1250 }, lastUsed: null, passengers: 2 })).toBe('triciclo_basico');
  });

  it('the triciclo has three seats, as its card says', () => {
    expect(SERVICE_SEATS.triciclo_basico).toBe(3);
  });
});

describe('decideDefaultService: as soon as it can no longer change', () => {
  const all = { moto_standard: 580, triciclo_basico: 1250, auto_standard: 1450, auto_confort: 1885 };

  it('the last vehicle with its price: decided, whatever else is still on its way', () => {
    expect(decideDefaultService({ prices: { triciclo_basico: 1250 }, pending: ['moto_standard', 'auto_confort'], lastUsed: 'triciclo_basico', passengers: 1 }))
      .toBe('triciclo_basico');
  });

  it('the last vehicle still being priced: wait', () => {
    expect(decideDefaultService({ prices: { moto_standard: 580 }, pending: ['auto_standard'], lastUsed: 'auto_standard', passengers: 1 }))
      .toBe('wait');
  });

  it('the cheapest is to be chosen and a vehicle that fits is still being priced: wait', () => {
    expect(decideDefaultService({ prices: { triciclo_basico: 1250 }, pending: ['moto_standard'], lastUsed: null, passengers: 1 }))
      .toBe('wait');
    // The last one used failed: the cheapest, so the others count.
    expect(decideDefaultService({ prices: { auto_standard: 1450 }, pending: ['moto_standard'], lastUsed: 'triciclo_basico', passengers: 1 }))
      .toBe('wait');
  });

  it("a vehicle that does not fit can be on its way: it does not change the choice", () => {
    expect(decideDefaultService({ prices: { triciclo_basico: 1250, auto_standard: 1450, auto_confort: 1885 }, pending: ['moto_standard'], lastUsed: null, passengers: 2 }))
      .toBe('triciclo_basico');
  });

  it('nothing on its way: what pickDefaultService picks', () => {
    expect(decideDefaultService({ prices: all, pending: [], lastUsed: null, passengers: 1 })).toBe('moto_standard');
    expect(decideDefaultService({ prices: {}, pending: [], lastUsed: 'auto_standard', passengers: 1 })).toBeNull();
    // A delivery or Moto Deportiva on its way is not a default.
    expect(decideDefaultService({ prices: all, pending: ['mensajeria', 'moto_deportiva'], lastUsed: null, passengers: 1 })).toBe('moto_standard');
  });
});

describe('defaultSelectionState: what the default lets the booking request', () => {
  const base = { chosen: false, decided: true, selected: 'moto_standard', passengers: 1 } as const;

  it("the rider's own choice is requestable, whatever the default would say", () => {
    expect(defaultSelectionState({ ...base, chosen: true, decided: false, decision: 'wait', passengers: 2 })).toBe('ready');
  });

  it('decided for this trip and these people, and it fits: requestable, even while prices refresh', () => {
    expect(defaultSelectionState({ ...base, decision: 'wait' })).toBe('ready');
    expect(defaultSelectionState({ ...base, decision: 'moto_standard' })).toBe('ready');
  });

  it('not decided for these people yet: wait while it can change, or until the new choice is applied', () => {
    expect(defaultSelectionState({ ...base, decided: false, decision: 'wait', passengers: 2 })).toBe('wait');
    expect(defaultSelectionState({ ...base, decided: false, decision: 'triciclo_basico', passengers: 2 })).toBe('wait');
    expect(defaultSelectionState({ ...base, decided: false, decision: 'moto_standard' })).toBe('ready');
  });

  it('nothing that fits has a price: an automatic selection without room is never requestable', () => {
    expect(defaultSelectionState({ ...base, decided: false, decision: null, passengers: 2 })).toBe('no_fit');
    // A Triciclo for three is fine; a delivery has no seat count here.
    expect(defaultSelectionState({ ...base, decided: false, decision: null, selected: 'triciclo_basico', passengers: 3 })).toBe('ready');
    expect(fitsPassengers('mensajeria', 6)).toBe(true);
  });
});

describe('the last vehicle, stored per account', () => {
  beforeEach(async () => { await AsyncStorage.clear(); });

  it('stores a passenger vehicle and reads it back', async () => {
    await rememberLastService('u1', 'auto_standard');
    expect(await AsyncStorage.getItem(lastServiceKey('u1'))).toBe('auto_standard');
    expect(await readLastService('u1')).toBe('auto_standard');
    expect(await readLastService('u2')).toBeNull();
  });

  it('does not store a delivery or Moto Deportiva, and ignores junk', async () => {
    await rememberLastService('u1', 'mensajeria');
    await rememberLastService('u1', 'moto_deportiva');
    expect(await readLastService('u1')).toBeNull();
    await AsyncStorage.setItem(lastServiceKey('u1'), 'helicoptero');
    expect(await readLastService('u1')).toBeNull();
    expect(await readLastService(null)).toBeNull();
  });
});

describe('tabBarHidden', () => {
  it('hides the bar on the home tab while booking, and only there', () => {
    expect(tabBarHidden('selecting', 'index')).toBe(true);
    expect(tabBarHidden('selecting', 'wallet')).toBe(false);
    expect(tabBarHidden('idle', 'index')).toBe(false);
  });

  it('keeps hiding it on every tab during a ride (BUG-235)', () => {
    for (const step of ['searching', 'active', 'reviewing']) {
      expect(tabBarHidden(step, 'index')).toBe(true);
      expect(tabBarHidden(step, 'wallet')).toBe(true);
    }
    expect(tabBarHidden('completed', 'index')).toBe(false);
  });
});

describe('shareRideDiscount, the rule of 00559', () => {
  const terms7 = { pctPerSeat: 7, capacity: 4 };

  it('7 % per free seat on the fare without stops, floored', () => {
    // 1,250 × 3 free seats × 7 % = 262.5
    expect(shareRideDiscount({ base: 1250, occupied: 1, terms: terms7 })).toEqual({ discount: 262, freeSeats: 3, occupied: 1 });
    expect(shareRideDiscount({ base: 1250, occupied: 3, terms: terms7 })).toEqual({ discount: 87, freeSeats: 1, occupied: 3 });
  });

  it('follows the setting: 5 % on 1,000 with 3 free seats is 150, not 210 (plan review P1-01)', () => {
    expect(shareRideDiscount({ base: 1000, occupied: 1, terms: { pctPerSeat: 5, capacity: 4 } }).discount).toBe(150);
  });

  it('follows the capacity: 5 seats leave 4 free', () => {
    expect(shareRideDiscount({ base: 1000, occupied: 1, terms: { pctPerSeat: 5, capacity: 5 } })).toEqual({ discount: 200, freeSeats: 4, occupied: 1 });
    expect(maxSharedOccupied({ pctPerSeat: 5, capacity: 5 })).toBe(4);
    expect(maxSharedOccupied(terms7)).toBe(3);
  });

  it('clamps the seats taken to 1 … capacity − 1, like the server', () => {
    expect(shareRideDiscount({ base: 1000, occupied: 0, terms: terms7 }).occupied).toBe(1);
    expect(shareRideDiscount({ base: 1000, occupied: 9, terms: terms7 })).toEqual({ discount: 70, freeSeats: 1, occupied: 3 });
  });

  it('never more than the fare, never below 0', () => {
    expect(shareRideDiscount({ base: 1000, occupied: 1, terms: { pctPerSeat: 50, capacity: 4 } }).discount).toBe(1000);
    expect(shareRideDiscount({ base: 0, occupied: 1, terms: terms7 }).discount).toBe(0);
    expect(shareRideDiscount({ base: Number.NaN, occupied: 1, terms: terms7 }).discount).toBe(0);
  });

  it('a decimal setting floors like NUMERIC', () => {
    // 1,000 × 3 × 6.6 / 100 = 198 exactly; binary 6.6 must not give 197.
    expect(shareRideDiscount({ base: 1000, occupied: 1, terms: { pctPerSeat: 6.6, capacity: 4 } }).discount).toBe(198);
  });
});

describe('bookingMapPadding', () => {
  it('fits the trip between the address card and the sheet, 16 pt from each', () => {
    // 780 pt screen, address card ends at 175, a 390 pt sheet starts at 390.
    expect(bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: 390 })).toEqual({ top: 191, bottom: 406 });
  });

  it('the fitted box never reaches under the sheet: the reviewer’s 800/640 case holds (P1-02)', () => {
    // A 640 pt sheet on an 800 pt map starts at y = 160, above the address card.
    expect(bookingMapPadding({ mapHeight: 800, topReserved: 96, sheetTop: 160 })).toBe('hold');
  });

  it('counts the keyboard: the sheet raised on it holds the camera', () => {
    // iOS: a 336 pt keyboard lifts a 390 pt sheet to y = 54.
    expect(bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: 780 - 336 - 390 })).toBe('hold');
  });

  it('the delivery sheet at its tallest leaves exactly the minimum band', () => {
    const max = deliverySheetMaxHeight(780, 175);
    expect(max).toBe(453);
    const pad = bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: 780 - max });
    expect(pad).toEqual({ top: 191, bottom: 469 });
    if (pad === 'hold' || pad === null) throw new Error('unexpected');
    expect(780 - pad.top - pad.bottom).toBe(MAP_BAND_MIN);
    // One more point and the camera holds.
    expect(bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: 780 - max - 1 })).toBe('hold');
  });

  // The points of the trip were fitted, not its pins: the drop of a destination to the north went
  // under the address card, and the pickup under the distance over the sheet (TG-8).
  describe('the pins of the trip', () => {
    const NORTH = { latitude: 23.16, longitude: -82.37 };
    const MIDDLE = { latitude: 23.14, longitude: -82.36 };
    const SOUTH = { latitude: 23.12, longitude: -82.38 };
    const at = { mapHeight: 844, topReserved: 175, sheetTop: 470 };

    it('a destination to the north keeps its whole drop under the card, and the pickup over the distance', () => {
      const reach = tripPinReach({ pickup: SOUTH, dropoff: NORTH, stops: [] });
      expect(reach).toEqual({ top: 51, bottom: MAP_PICKUP_SIZE.disc / 2 });
      const pad = bookingMapPadding({ ...at, reach }) as { top: number; bottom: number };
      expect(pad.top - at.topReserved).toBeGreaterThanOrEqual(51);
      expect(pad.bottom - (at.mapHeight - at.sheetTop)).toBeGreaterThanOrEqual(OVER_SHEET + MAP_PICKUP_SIZE.disc / 2);
    });

    it('a destination to the south stands on its point: only the distance is under it', () => {
      const reach = tripPinReach({ pickup: NORTH, dropoff: SOUTH, stops: [] });
      expect(reach).toEqual({ top: MAP_PICKUP_SIZE.disc / 2, bottom: 0 });
    });

    it('a stop farther out than both ends counts', () => {
      const reach = tripPinReach({ pickup: MIDDLE, dropoff: { ...MIDDLE, longitude: -82.4 }, stops: [SOUTH] });
      expect(reach.bottom).toBeGreaterThan(0);
      expect(reach.top).toBe(51);
    });

    it('on a small screen the pins share what there is, and the trip never gets smaller than its minimum', () => {
      const reach = tripPinReach({ pickup: SOUTH, dropoff: NORTH, stops: [] });
      const max = deliverySheetMaxHeight(780, 175);
      const pad = bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: 780 - max, reach }) as { top: number; bottom: number };
      expect(780 - pad.top - pad.bottom).toBe(88);
      expect(pad.top).toBeGreaterThan(191);
      expect(pad.bottom).toBeGreaterThan(469);
    });

    it('nothing chosen yet: no reach', () => {
      expect(tripPinReach({ pickup: null, dropoff: null, stops: [] })).toEqual({ top: 0, bottom: 0 });
    });
  });

  it('a sheet on the Android keyboard: half the screen, and under the status bar on a short phone (TG-84)', () => {
    expect(keyboardSheetMaxHeight(800, 300, 24)).toBe(400);
    expect(keyboardSheetMaxHeight(569, 300, 24)).toBe(245);
    // Nothing left over the keyboard: never a negative height.
    expect(keyboardSheetMaxHeight(300, 300, 24)).toBe(0);
  });

  it('not measured yet: no padding, the map keeps its own', () => {
    expect(bookingMapPadding({ mapHeight: null, topReserved: 175, sheetTop: 390 })).toBeNull();
    expect(bookingMapPadding({ mapHeight: 780, topReserved: undefined, sheetTop: 390 })).toBeNull();
    expect(bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: Number.NaN })).toBeNull();
  });
});
