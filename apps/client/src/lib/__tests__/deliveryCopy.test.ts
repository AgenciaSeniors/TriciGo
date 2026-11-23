import { describe, expect, it } from 'vitest';
import {
  DELIVERY_COPY_VARIANTS,
  DELIVERY_PROOF_KEYS,
  celebratesFirstRide,
  completionTitleKey,
  isDeliveryRide,
  ratedTitleKey,
  rideCopyKey,
} from '../deliveryCopy';
import es from '../../../../../packages/i18n/src/locales/es/rider.json';
import en from '../../../../../packages/i18n/src/locales/en/rider.json';
import pt from '../../../../../packages/i18n/src/locales/pt/rider.json';

// QA R9-05: on a delivery the app talked to the sender as if they were riding
// ("Llegaste a tu destino", "¡Disfruta el trayecto!", "Viaje completado").

describe('isDeliveryRide', () => {
  it('is true for a cargo ride', () => {
    expect(isDeliveryRide({ ride_mode: 'cargo' })).toBe(true);
  });

  it.each([{ ride_mode: 'passenger' }, { ride_mode: null }, {}, null, undefined])(
    'is false for %j',
    (ride) => {
      expect(isDeliveryRide(ride)).toBe(false);
    },
  );
});

describe('rideCopyKey', () => {
  it('swaps a ride key for its delivery variant on a delivery', () => {
    expect(rideCopyKey('ride.in_progress', true)).toBe('delivery_trip.in_progress');
    expect(rideCopyKey('ride.trip_started_notif', true)).toBe('delivery_trip.trip_started_notif');
    expect(rideCopyKey('ride.completed', true)).toBe('delivery_trip.completed');
  });

  it('keeps the ride key on a passenger ride', () => {
    expect(rideCopyKey('ride.in_progress', false)).toBe('ride.in_progress');
  });

  // Review note (access): a plain object lookup would hand back Object.prototype members.
  it.each(['__proto__', 'toString', 'constructor'])('returns %s unchanged', (key) => {
    expect(rideCopyKey(key, true)).toBe(key);
  });

  it('keeps a key that has no delivery variant', () => {
    // "Conductor asignado" is as true for a delivery as for a ride.
    expect(rideCopyKey('ride.driver_assigned', true)).toBe('ride.driver_assigned');
  });
});

// Cross-review R1-01: a user's first completed ride is celebrated with "¡Tu primer viaje con
// TriciGo!", and that took priority over the delivery title.
describe('end-of-ride titles', () => {
  it('celebrates a first ride, never a first delivery (bigger tick, invite link)', () => {
    expect(celebratesFirstRide(false, true)).toBe(true);
    expect(celebratesFirstRide(true, true)).toBe(false);
    expect(celebratesFirstRide(false, false)).toBe(false);
    expect(celebratesFirstRide(true, false)).toBe(false);
  });

  it.each([
    [true, false, 'delivery_trip.completed'],
    [true, true, 'delivery_trip.completed'],
    [false, false, 'ride.completed'],
    [false, true, 'ride.first_ride_title'],
  ])('completed screen: delivery %s, first ride %s -> %s', (isDelivery, isFirstRide, key) => {
    expect(completionTitleKey(isDelivery, isFirstRide)).toBe(key);
  });

  it.each([
    [true, false, 'ride.review_thanks'],
    [true, true, 'ride.review_thanks'],
    [false, false, 'ride.review_thanks'],
    [false, true, 'ride.first_ride_title'],
  ])('after rating: delivery %s, first ride %s -> %s', (isDelivery, isFirstRide, key) => {
    expect(ratedTitleKey(isDelivery, isFirstRide)).toBe(key);
  });
});

type Dict = Record<string, unknown>;

function lookup(dict: Dict, key: string): unknown {
  return key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Dict)[part] : undefined),
    dict,
  );
}

const placeholders = (text: string) => (text.match(/\{\{\s*(\w+)\s*\}\}/g) ?? []).sort();

const deliveryKeys = [...Object.values(DELIVERY_COPY_VARIANTS), ...DELIVERY_PROOF_KEYS];

describe.each([
  ['es', es],
  ['en', en],
  ['pt', pt],
] as const)('delivery copy in %s', (_lang, dict) => {
  it.each(deliveryKeys)('has %s', (key) => {
    const text = lookup(dict as Dict, key);
    expect(typeof text).toBe('string');
    expect((text as string).trim()).not.toBe('');
  });

  // Review note (dispatch): the stepper shows "En camino · 2/5" on the way to the pickup; the
  // delivery's step 4 needs another name, or only the counter tells them apart.
  it('names the delivery in-progress step apart from the driver en route step', () => {
    const enRoute = lookup(dict as Dict, 'ride.status_driver_en_route');
    const deliveryInProgress = lookup(dict as Dict, 'delivery_trip.status_in_progress');
    expect(typeof enRoute).toBe('string');
    expect(deliveryInProgress).not.toBe(enRoute);
  });

  // A variant has to fill the same {{placeholders}} as the ride key it replaces,
  // or the caller's options would leave a raw "{{time}}" on screen.
  it.each(Object.entries(DELIVERY_COPY_VARIANTS))('%s and its variant take the same values', (rideKey, deliveryKey) => {
    const rideText = lookup(dict as Dict, rideKey);
    const deliveryText = lookup(dict as Dict, deliveryKey);
    expect(typeof rideText).toBe('string');
    expect(placeholders(deliveryText as string)).toEqual(placeholders(rideText as string));
  });
});
