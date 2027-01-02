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
import { decideDefaultService, defaultSelectionState, pickDefaultService } from '../defaultService';
import { tabBarHidden, tabBarHeight } from '../tabBar';
import { fitsPassengers, MAP_PICKUP_SIZE, MAX_SEATS, maxSharedOccupied, noRoomReason, SERVICE_SEATS, shareRideDiscount, type GeoPoint } from '@tricigo/utils';
import { bookingMapPadding, bookingSheetLayout, bookingSheetMaxHeight, keyboardSheetMaxHeight, MAP_STRIP, OVER_SHEET, tripPinReach } from '../mapPadding';
import { lastServiceKey, readLastService, rememberLastService } from '@/services/lastService';
import riderEs from '../../../../../packages/i18n/src/locales/es/rider.json';
import riderEn from '../../../../../packages/i18n/src/locales/en/rider.json';
import riderPt from '../../../../../packages/i18n/src/locales/pt/rider.json';

/** What does not scroll in the sheet: the handle, "Solicitar viaje" and the padding, with no notice over the button. */
const BUTTON_ONLY = 96;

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
    expect(pickDefaultService({ prices, lastUsed: null, passengers: 7 })).toBeNull();
  });

  it('five and six people only fit in a triciclo, whatever was used last (TG-478)', () => {
    for (const passengers of [5, 6]) {
      expect(pickDefaultService({ prices, lastUsed: null, passengers })).toBe('triciclo_basico');
      expect(pickDefaultService({ prices, lastUsed: 'auto_confort', passengers })).toBe('triciclo_basico');
    }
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

  it('the triciclo takes six people, as its card says', () => {
    expect(SERVICE_SEATS.triciclo_basico).toBe(6);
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
    expect(defaultSelectionState({ ...base, chosen: true, decided: false, decision: 'wait' })).toBe('ready');
    expect(defaultSelectionState({ ...base, chosen: true, decided: false, decision: 'wait', selected: 'auto_standard', passengers: 4 })).toBe('ready');
  });

  it('a vehicle the rider chose without room for everyone is not requestable (TG-478)', () => {
    const chosen = { ...base, chosen: true, decision: 'moto_standard' } as const;
    expect(defaultSelectionState({ ...chosen, passengers: 2 })).toBe('no_room');
    expect(defaultSelectionState({ ...chosen, selected: 'moto_deportiva', passengers: 2 })).toBe('no_room');
    expect(defaultSelectionState({ ...chosen, selected: 'moto_deportiva' })).toBe('ready');
    expect(defaultSelectionState({ ...chosen, selected: 'auto_standard', passengers: 5 })).toBe('no_room');
    expect(defaultSelectionState({ ...chosen, selected: 'triciclo_basico', passengers: 6 })).toBe('ready');
    expect(defaultSelectionState({ ...chosen, selected: 'mensajeria', passengers: 6 })).toBe('ready');
  });

  it('more people than any vehicle takes: no price to wait for, chosen or not (TG-478)', () => {
    expect(defaultSelectionState({ ...base, decided: false, decision: 'wait', passengers: 7 })).toBe('no_room');
    expect(defaultSelectionState({ ...base, chosen: true, decision: null, selected: 'triciclo_basico', passengers: 7 })).toBe('no_room');
  });

  it('says whose seats fall short, and the texts carry the seats of SERVICE_SEATS (TG-478)', () => {
    expect(noRoomReason('moto_standard', 1)).toBeNull();
    expect(noRoomReason('moto_standard', 3)).toBe('moto');
    expect(noRoomReason('moto_deportiva', 2)).toBe('moto');
    expect(noRoomReason('auto_standard', 5)).toBe('auto');
    expect(noRoomReason('auto_confort', 6)).toBe('auto');
    expect(noRoomReason('triciclo_basico', 6)).toBeNull();
    expect(noRoomReason('triciclo_basico', 7)).toBe('any');
    // A triciclo holds the maximum: it never falls short on its own. Both cars share one text.
    expect(SERVICE_SEATS.triciclo_basico).toBe(MAX_SEATS);
    expect(SERVICE_SEATS.auto_confort).toBe(SERVICE_SEATS.auto_standard);
    for (const rider of [riderEs, riderEn, riderPt]) {
      expect(rider.ride.no_room_moto).toContain(` ${SERVICE_SEATS.moto_standard} `);
      expect(rider.ride.no_room_auto).toContain(` ${SERVICE_SEATS.auto_standard} `);
      expect(rider.service_desc.triciclo_basico).toContain(` ${SERVICE_SEATS.triciclo_basico} `);
      expect(rider.ride.no_room_any).toContain(` ${MAX_SEATS} `);
    }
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

  it('hides it during a ride on the home tab, where the ride is, and never on the others (BUG-235, TG-90)', () => {
    for (const step of ['searching', 'active']) {
      expect(tabBarHidden(step, 'index')).toBe(true);
      for (const tab of ['rides', 'wallet', 'profile']) expect(tabBarHidden(step, tab)).toBe(false);
    }
    expect(tabBarHidden('completed', 'index')).toBe(false);
  });

  it('its height counts the navigation bar, and is 0 where it is hidden', () => {
    expect(tabBarHeight('completed', 'index', 48)).toBe(108);
    expect(tabBarHeight('active', 'index', 48)).toBe(0);
    expect(tabBarHeight('active', 'rides', 48)).toBe(108);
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
  const NORTH = { latitude: 23.16, longitude: -82.37 };
  const MIDDLE = { latitude: 23.14, longitude: -82.36 };
  const SOUTH = { latitude: 23.12, longitude: -82.38 };
  const DISC = MAP_PICKUP_SIZE.disc / 2;
  type Trip = { pickup: GeoPoint; dropoff: GeoPoint; stops: GeoPoint[] };

  /**
   * Where the pins end up on the phone, top and bottom, once Mapbox fits the points of the trip
   * into what the paddings leave. A flat trip is limited by the width and lies in the middle.
   */
  function pinsOnScreen({ pickup, dropoff, stops }: Trip, pad: { top: number; bottom: number }, mapHeight: number) {
    const lat = [pickup, dropoff, ...stops].map((p) => p.latitude);
    const [north, span] = [Math.max(...lat), Math.max(...lat) - Math.min(...lat)];
    const band = mapHeight - pad.top - pad.bottom;
    const y = (p: GeoPoint) => pad.top + (span > 0 ? ((north - p.latitude) / span) * band : band / 2);
    return {
      pickup: { top: y(pickup) - DISC, bottom: y(pickup) + DISC },
      dropoff: { top: y(dropoff) - 51, bottom: y(dropoff) },
      band,
    };
  }

  const TRIPS: Array<[string, Trip]> = [
    ['the destination to the north', { pickup: SOUTH, dropoff: NORTH, stops: [] }],
    ['the destination to the south', { pickup: NORTH, dropoff: SOUTH, stops: [] }],
    ['a flat trip', { pickup: { ...MIDDLE, longitude: -82.4 }, dropoff: MIDDLE, stops: [] }],
    ['a stop farther north than both ends', { pickup: MIDDLE, dropoff: SOUTH, stops: [NORTH] }],
    ['a stop farther south than both ends', { pickup: NORTH, dropoff: MIDDLE, stops: [SOUTH] }],
  ];
  // The card of the addresses on a phone of 360 x 800: two rows, a row more per stop, "Agregar parada" up to the third.
  const CARDS: Array<[number, number]> = [[0, 214], [1, 259], [2, 304], [3, 304]];

  // On that phone the card covered half the head of the destination, and with a stop the map gave
  // up framing the trip: the line went under the card and nobody could see where it arrived.
  describe.each(CARDS)('360 x 800 with %i stops', (_stops, topReserved) => {
    const sheetTop = 800 - bookingSheetMaxHeight({ mapHeight: 800, topReserved, isDelivery: false, fixed: BUTTON_ONLY });
    it.each(TRIPS)('both ends can be seen whole: %s', (_name, trip) => {
      const pad = bookingMapPadding({ mapHeight: 800, topReserved, sheetTop, reach: tripPinReach(trip) });
      if (pad === null || pad === 'hold') throw new Error(`the map does not frame the trip: ${pad}`);
      const { pickup, dropoff, band } = pinsOnScreen(trip, pad, 800);
      for (const pin of [pickup, dropoff]) {
        expect(pin.top).toBeGreaterThanOrEqual(topReserved);
        // Over the distance, which floats over the sheet.
        expect(pin.bottom).toBeLessThanOrEqual(sheetTop - OVER_SHEET + 1);
      }
      expect(band).toBeGreaterThanOrEqual(50);
    });
  });

  it('with room to spare the pins ask for theirs and no more', () => {
    const reach = tripPinReach({ pickup: SOUTH, dropoff: NORTH, stops: [] });
    expect(reach).toEqual({ top: 51, bottom: DISC });
    const pad = bookingMapPadding({ mapHeight: 844, topReserved: 175, sheetTop: 470, reach });
    expect(pad).toEqual({ top: 175 + 51 + 8, bottom: Math.round(844 - 470 + DISC + OVER_SHEET) });
  });

  it('a phone of 569 points: no room for everything, so the distance goes over the trip before a pin goes under a card', () => {
    const topReserved = 214;
    const sheetTop = 569 - bookingSheetMaxHeight({ mapHeight: 569, topReserved, isDelivery: false, fixed: BUTTON_ONLY });
    const trip = { pickup: SOUTH, dropoff: NORTH, stops: [] };
    const pad = bookingMapPadding({ mapHeight: 569, topReserved, sheetTop, reach: tripPinReach(trip) }) as { top: number; bottom: number };
    const { pickup, dropoff } = pinsOnScreen(trip, pad, 569);
    // Two points of the head at most, not half of it.
    expect(dropoff.top).toBeGreaterThanOrEqual(topReserved - 2);
    expect(pickup.bottom).toBeLessThanOrEqual(sheetTop + 2);
  });

  it('a sheet as high as the card (the keyboard is open): the last framing stays', () => {
    const reach = tripPinReach({ pickup: SOUTH, dropoff: NORTH, stops: [] });
    expect(bookingMapPadding({ mapHeight: 800, topReserved: 96, sheetTop: 150, reach })).toBe('hold');
    // iOS: a 336 pt keyboard lifts a 390 pt sheet to y = 54.
    expect(bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: 780 - 336 - 390, reach })).toBe('hold');
  });

  it('a destination to the south stands on its point: only the distance is under it', () => {
    expect(tripPinReach({ pickup: NORTH, dropoff: SOUTH, stops: [] })).toEqual({ top: DISC, bottom: 0 });
  });

  it('nothing chosen yet: no reach', () => {
    expect(tripPinReach({ pickup: null, dropoff: null, stops: [] })).toEqual({ top: 0, bottom: 0 });
  });

  describe('how tall the sheet may be', () => {
    it('half the screen, unless the addresses leave the trip without its strip of map', () => {
      expect(bookingSheetMaxHeight({ mapHeight: 844, topReserved: 175, isDelivery: false, fixed: BUTTON_ONLY })).toBe(422);
      expect(bookingSheetMaxHeight({ mapHeight: 800, topReserved: 304, isDelivery: false, fixed: BUTTON_ONLY })).toBe(800 - 304 - MAP_STRIP);
    });

    it('a delivery has a long form: it may pass half the screen, and leaves the same strip', () => {
      expect(bookingSheetMaxHeight({ mapHeight: 844, topReserved: 175, isDelivery: true, fixed: BUTTON_ONLY })).toBe(844 - 175 - MAP_STRIP);
    });

    it('never so low that the vehicles cannot be read: letters at 200 % make the card of the addresses tall', () => {
      expect(bookingSheetMaxHeight({ mapHeight: 800, topReserved: 480, isDelivery: false, fixed: BUTTON_ONLY })).toBe(240);
      expect(bookingSheetMaxHeight({ mapHeight: 400, topReserved: 300, isDelivery: true, fixed: BUTTON_ONLY })).toBe(200);
    });

    // The notice of a balance that is too short stands over the button: 128 points tall, 272 at 200 %.
    // It was not counted, so the vehicles were gone and "Solicitar viaje" was cut by the screen's edge.
    it('a notice over the button does not take the room of the vehicles, and never sends the button off the screen', () => {
      expect(bookingSheetMaxHeight({ mapHeight: 640, topReserved: 330, isDelivery: false, fixed: BUTTON_ONLY + 128 })).toBe(320);
      expect(bookingSheetMaxHeight({ mapHeight: 800, topReserved: 480, isDelivery: false, fixed: BUTTON_ONLY + 128 })).toBe(368);
      expect(bookingSheetMaxHeight({ mapHeight: 800, topReserved: 480, isDelivery: false, fixed: BUTTON_ONLY + 272 + 48 })).toBe(416);
    });

    // Fixed over the button it left the list of vehicles 0 points at 200 %, and 64 on a phone 640 tall.
    // Measured on the screens, with the 24 points of the bar of the phone.
    it.each([
      // phone, address card, notice, where the notice goes, the sheet
      [800, 216, 136, false, 400], // the usual letters: 144 points of list
      [800, 240, 158, false, 400], // 130 %
      [640, 216, 136, true, 320],
      [640, 240, 158, true, 320],
      [800, 332, 280, true, 400], // 200 %
      [640, 332, 280, true, 264], // the Mapbox logo keeps its strip under the addresses (logoStrip.test.ts)
      [800, 480, 280, true, 276], // 200 % and stops
    ])('%i tall, addresses to %i and a notice of %i: in the list %s, a sheet of %i', (mapHeight, topReserved, notice, noticeInList, maxHeight) => {
      expect(bookingSheetLayout({ mapHeight, topReserved, isDelivery: false, fixed: BUTTON_ONLY + 24, line: 0, notice })).toEqual({ maxHeight, noticeInList });
    });

    it('without a notice the sheet is what it was', () => {
      expect(bookingSheetLayout({ mapHeight: 800, topReserved: 480, isDelivery: false, fixed: BUTTON_ONLY, line: 0, notice: 0 })).toEqual({ maxHeight: 240, noticeInList: false });
    });

    // The line says that there is no connection, or why a tap failed: it comes and goes.
    describe('the line over the button', () => {
      const at = (mapHeight: number, topReserved: number, notice: number, line: number, foreseen: { offlineLine?: number; inListAlready?: boolean } = {}) =>
        bookingSheetLayout({ mapHeight, topReserved, isDelivery: false, fixed: BUTTON_ONLY, line, notice, ...foreseen });

      it('counts: with it the notice over the button left 64 points of list, and the logo 8 under the sheet', () => {
        // Codex, TG8-R1-03.
        expect(at(640, 292, 136, 24)).toEqual({ maxHeight: 640 - 292 - 44, noticeInList: true });
        // Without it there is room for all, just. It will come, so the notice is already in its place.
        expect(at(640, 292, 136, 0)).toEqual({ maxHeight: 304, noticeInList: false });
        expect(at(640, 292, 136, 0, { offlineLine: 24 })).toEqual({ maxHeight: 304, noticeInList: true });
        expect(at(740, 216, 200, 0)).toEqual({ maxHeight: 370, noticeInList: false });
        expect(at(740, 216, 200, 0, { offlineLine: 24 })).toEqual({ maxHeight: 370, noticeInList: true });
        expect(at(740, 216, 200, 24, { offlineLine: 24 })).toEqual({ maxHeight: 370, noticeInList: true });
      });

      it('where there is room for all of it the notice stays over the button', () => {
        for (const line of [0, 24, 48]) expect(at(800, 216, 136, line, { offlineLine: 24 })).toEqual({ maxHeight: 400, noticeInList: false });
      });

      it('a notice that a line has moved does not come back when the line goes', () => {
        expect(at(740, 216, 200, 60).noticeInList).toBe(true);
        expect(at(740, 216, 200, 0, { inListAlready: true }).noticeInList).toBe(true);
        expect(at(740, 216, 0, 0, { inListAlready: true }).noticeInList).toBe(false);
      });
    });
  });

  it('a sheet on the Android keyboard: half the screen, and under the status bar on a short phone (TG-84)', () => {
    expect(keyboardSheetMaxHeight(800, 300, 24)).toBe(400);
    expect(keyboardSheetMaxHeight(569, 300, 24)).toBe(245);
    // Nothing left over the keyboard: never a negative height.
    expect(keyboardSheetMaxHeight(300, 300, 24)).toBe(0);
  });

  it('not measured yet: no padding, the map keeps its own', () => {
    const reach = { top: 51, bottom: 0 };
    expect(bookingMapPadding({ mapHeight: null, topReserved: 175, sheetTop: 390, reach })).toBeNull();
    expect(bookingMapPadding({ mapHeight: 780, topReserved: undefined, sheetTop: 390, reach })).toBeNull();
    expect(bookingMapPadding({ mapHeight: 780, topReserved: 175, sheetTop: Number.NaN, reach })).toBeNull();
  });
});
