import { describe, expect, it } from 'vitest';
import { bookingCtaState, deliveryDraftProblems, isDeliveryDraftComplete, isTooCloseToRide, MAX_RIDE_DISTANCE_M, MIN_RIDE_DISTANCE_M, tooFarToRide } from '../bookingCta';

const complete = {
  packageDescription: 'Una caja de zapatos',
  recipientName: 'Ana',
  recipientPhone: '55551234',
  estimatedWeightKg: '',
  packageLengthCm: '',
  packageWidthCm: '',
  packageHeightCm: '',
  deliveryVehicleType: 'moto',
};

describe('isDeliveryDraftComplete (QA R5-11)', () => {
  it('needs what is sent, who receives it, their phone and a vehicle', () => {
    expect(isDeliveryDraftComplete(complete)).toBe(true);
    expect(isDeliveryDraftComplete({ ...complete, packageDescription: '  ' })).toBe(false);
    expect(isDeliveryDraftComplete({ ...complete, recipientName: '' })).toBe(false);
    expect(isDeliveryDraftComplete({ ...complete, recipientPhone: ' ' })).toBe(false);
    expect(isDeliveryDraftComplete({ ...complete, deliveryVehicleType: null })).toBe(false);
  });

  // TG-9 point 6: the same rules as the web (deliveryFormProblems).
  it('refuses a phone, a weight or a measure that cannot be right', () => {
    expect(isDeliveryDraftComplete({ ...complete, recipientPhone: '5555123' })).toBe(false);
    expect(isDeliveryDraftComplete({ ...complete, estimatedWeightKg: '2000' })).toBe(false);
    expect(isDeliveryDraftComplete({ ...complete, packageWidthCm: '0' })).toBe(false);
    expect(isDeliveryDraftComplete({ ...complete, estimatedWeightKg: '2.5', packageLengthCm: '40' })).toBe(true);
  });
});

describe('deliveryDraftProblems', () => {
  it('names the fields to fix, and nothing when the form is fine', () => {
    expect(deliveryDraftProblems(complete)).toEqual([]);
    expect(deliveryDraftProblems({ ...complete, recipientPhone: '5555123', estimatedWeightKg: '2000' })).toEqual([
      { field: 'recipient_phone', code: 'invalid' },
      { field: 'weight', code: 'invalid' },
    ]);
  });
});

describe('bookingCtaState', () => {
  const base = {
    hasPickup: true,
    hasDropoff: true,
    hasEstimate: true,
    estimating: false,
    isDelivery: false,
    deliveryComplete: false,
  };

  it('without room for everyone the button is off, priced or not (TG-478)', () => {
    expect(bookingCtaState({ ...base, noRoom: true })).toEqual({ kind: 'no_room', disabled: true });
    expect(bookingCtaState({ ...base, noRoom: true, hasEstimate: false, estimating: true })).toEqual({ kind: 'no_room', disabled: true });
    expect(bookingCtaState({ ...base, noRoom: true, tooFar: true })).toEqual({ kind: 'too_far', disabled: true });
  });

  it('lets a priced ride be requested', () => {
    expect(bookingCtaState(base)).toEqual({ kind: 'request', disabled: false });
  });

  it('asks for the places only while one is missing', () => {
    expect(bookingCtaState({ ...base, hasPickup: false, hasEstimate: false })).toEqual({ kind: 'select_locations', disabled: true });
    expect(bookingCtaState({ ...base, hasDropoff: false, hasEstimate: false })).toEqual({ kind: 'select_locations', disabled: true });
  });

  // TG-100: the chosen Moto Deportiva stopped being available. Its last price is not one to ask for.
  it('a chosen service nobody can ask for now: off, with or without a price', () => {
    const off = { kind: 'service_unavailable', disabled: true };
    expect(bookingCtaState({ ...base, serviceUnavailable: true })).toEqual(off);
    expect(bookingCtaState({ ...base, serviceUnavailable: true, estimating: true })).toEqual(off);
    expect(bookingCtaState({ ...base, serviceUnavailable: true, hasEstimate: false })).toEqual(off);
    // What another vehicle would not change either is said first.
    expect(bookingCtaState({ ...base, serviceUnavailable: true, tooFar: true }).kind).toBe('too_far');
  });

  it('says it is calculating while the price is on its way', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false, estimating: true })).toEqual({ kind: 'calculating', disabled: true });
  });

  // TG-106: a failed price is said above the button, and the button tries again.
  it('does not ask for places that are already chosen when there is no price (QA R5-05): it retries', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false })).toEqual({ kind: 'no_price', disabled: false });
  });

  // TG-106 (#1461's rule): a price on screen being priced again says "updating", not
  // "calculating", and waits (TG-79: no request at a price about to change).
  it('says "calculating" only while there is no price yet, and "updating" while the shown one is redone', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false, estimating: true })).toEqual({ kind: 'calculating', disabled: true });
    expect(bookingCtaState({ ...base, hasEstimate: true, estimating: true })).toEqual({ kind: 'updating', disabled: true });
    expect(bookingCtaState({ ...base, hasEstimate: true, estimating: false })).toEqual({ kind: 'request', disabled: false });
  });

  // TG-106: trying again cannot move a point into Cuba.
  it('a point outside Cuba is not retried', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false, outOfArea: true })).toEqual({ kind: 'out_of_area', disabled: true });
    expect(bookingCtaState({ ...base, hasEstimate: false, estimating: true, outOfArea: true })).toEqual({ kind: 'out_of_area', disabled: true });
    // A trip that is too short says that first.
    expect(bookingCtaState({ ...base, tooClose: true, outOfArea: true })).toEqual({ kind: 'too_close', disabled: true });
  });

  // TG-83: a trip shorter than the minimum says so, before "calculating" or "no price".
  it('says the pickup and the destination are too close, whatever else is going on', () => {
    expect(bookingCtaState({ ...base, tooClose: true })).toEqual({ kind: 'too_close', disabled: true });
    expect(bookingCtaState({ ...base, tooClose: true, hasEstimate: false, estimating: true })).toEqual({ kind: 'too_close', disabled: true });
    expect(bookingCtaState({ ...base, tooClose: true, hasEstimate: false })).toEqual({ kind: 'too_close', disabled: true });
    // A missing place still comes first: there is no trip yet.
    expect(bookingCtaState({ ...base, tooClose: true, hasDropoff: false })).toEqual({ kind: 'select_locations', disabled: true });
    expect(bookingCtaState({ ...base, tooClose: false })).toEqual({ kind: 'request', disabled: false });
  });

  // TG-357: a trip over the longest ride priced is not retried: trying again cannot shorten it.
  it('a trip too long says so and is not retried', () => {
    expect(bookingCtaState({ ...base, tooFar: true, hasEstimate: false })).toEqual({ kind: 'too_far', disabled: true });
    expect(bookingCtaState({ ...base, tooFar: true, hasEstimate: false, estimating: true })).toEqual({ kind: 'too_far', disabled: true });
    expect(bookingCtaState({ ...base, tooFar: true, hasDropoff: false })).toEqual({ kind: 'select_locations', disabled: true });
    // A point outside Cuba is also far: that reason first.
    expect(bookingCtaState({ ...base, tooFar: true, outOfArea: true })).toEqual({ kind: 'out_of_area', disabled: true });
  });

  it('tooFarToRide uses the limit of getLocalFareEstimate (50 km, straight line through the stops)', () => {
    expect(MAX_RIDE_DISTANCE_M).toBe(50_000);
    const havana = { latitude: 23.1352, longitude: -82.3597 };
    const varadero = { latitude: 23.1557, longitude: -81.2442 };
    const hotelNacional = { latitude: 23.1375, longitude: -82.3964 };
    expect(tooFarToRide(havana, varadero)).toBe('ends');
    expect(tooFarToRide(havana, hotelNacional)).toBeNull();
    expect(tooFarToRide(havana, hotelNacional, [varadero])).toBe('stops'); // TG-397
    expect(tooFarToRide(havana, null)).toBeNull();
    expect(tooFarToRide(havana, { latitude: Number.NaN, longitude: 0 })).toBeNull();
  });

  it('keeps a delivery disabled until its form is complete (QA R5-11)', () => {
    expect(bookingCtaState({ ...base, isDelivery: true, deliveryComplete: false })).toEqual({ kind: 'complete_delivery', disabled: true });
    expect(bookingCtaState({ ...base, isDelivery: true, deliveryComplete: true })).toEqual({ kind: 'request', disabled: false });
  });

  // TG-106: a delivery has no price until its vehicle is chosen.
  it('asks for the delivery vehicle before any price', () => {
    const delivery = { ...base, isDelivery: true, deliveryComplete: false, deliveryVehicleChosen: false };
    expect(bookingCtaState({ ...delivery, hasEstimate: false })).toEqual({ kind: 'choose_vehicle', disabled: true });
    expect(bookingCtaState({ ...delivery, hasEstimate: false, estimating: true })).toEqual({ kind: 'choose_vehicle', disabled: true });
    expect(bookingCtaState({ ...delivery, deliveryVehicleChosen: true })).toEqual({ kind: 'complete_delivery', disabled: true });
    // A passenger ride never asks for it.
    expect(bookingCtaState({ ...base, deliveryVehicleChosen: false })).toEqual({ kind: 'request', disabled: false });
  });
});

// TG-83: the rule requestEstimate and confirmRide apply (RIDE_CONFIG.MIN_DISTANCE_M).
describe('isTooCloseToRide', () => {
  // Calle 23 y 12, Vedado. 0.001° of latitude is about 111 m.
  const corner = { latitude: 23.1384, longitude: -82.3978 };

  it('uses the 200 m minimum of the ride config', () => {
    expect(MIN_RIDE_DISTANCE_M).toBe(200);
  });

  it('is true a few metres away and up to just under 200 m', () => {
    expect(isTooCloseToRide(corner, corner)).toBe(true);
    expect(isTooCloseToRide(corner, { latitude: 23.1385, longitude: -82.3978 })).toBe(true); // ~11 m
    expect(isTooCloseToRide(corner, { latitude: 23.1401, longitude: -82.3978 })).toBe(true); // ~189 m
  });

  it('is false from 200 m on', () => {
    expect(isTooCloseToRide(corner, { latitude: 23.1403, longitude: -82.3978 })).toBe(false); // ~211 m
    expect(isTooCloseToRide(corner, { latitude: 23.1352, longitude: -82.3597 })).toBe(false); // El Capitolio
  });

  it('is false when a point is missing or not a number: that is another problem', () => {
    expect(isTooCloseToRide(null, corner)).toBe(false);
    expect(isTooCloseToRide(corner, undefined)).toBe(false);
    expect(isTooCloseToRide(corner, { latitude: Number.NaN, longitude: -82.3978 })).toBe(false);
    expect(isTooCloseToRide({ latitude: 23.1384, longitude: Number.POSITIVE_INFINITY }, corner)).toBe(false);
  });
});
