import { describe, expect, it } from 'vitest';
import { bookingCtaState, deliveryDraftProblems, isDeliveryDraftComplete, isTooCloseToRide, MIN_RIDE_DISTANCE_M } from '../bookingCta';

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

  it('lets a priced ride be requested', () => {
    expect(bookingCtaState(base)).toEqual({ kind: 'request', disabled: false });
  });

  // TG-106: "Calculando…" next to a price already on screen. The 60 s re-price
  // of the same trip keeps the price, so the button keeps it too.
  it('keeps a price on screen requestable while the same trip is priced again', () => {
    expect(bookingCtaState({ ...base, estimating: true })).toEqual({ kind: 'request', disabled: false });
  });

  it('asks for the places only while one is missing', () => {
    expect(bookingCtaState({ ...base, hasPickup: false, hasEstimate: false })).toEqual({ kind: 'select_locations', disabled: true });
    expect(bookingCtaState({ ...base, hasDropoff: false, hasEstimate: false })).toEqual({ kind: 'select_locations', disabled: true });
  });

  it('says it is calculating while the price is on its way', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false, estimating: true })).toEqual({ kind: 'calculating', disabled: true });
  });

  it('does not ask for places that are already chosen when there is no price (QA R5-05)', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false })).toEqual({ kind: 'no_price', disabled: false });
  });

  // TG-106: "Solicitar envío · 3,371 CUP" with no vehicle chosen showed the flat
  // mensajería price, which matches no vehicle. Without one, no price.
  it('asks for the vehicle of a delivery before any price', () => {
    const delivery = { ...base, isDelivery: true, deliveryComplete: false, deliveryVehicleChosen: false };
    expect(bookingCtaState(delivery)).toEqual({ kind: 'choose_vehicle', disabled: true });
    expect(bookingCtaState({ ...delivery, hasEstimate: false })).toEqual({ kind: 'choose_vehicle', disabled: true });
    expect(bookingCtaState({ ...delivery, deliveryVehicleChosen: true })).toEqual({ kind: 'complete_delivery', disabled: true });
    // A passenger ride has no vehicle to choose.
    expect(bookingCtaState({ ...base, deliveryVehicleChosen: false })).toEqual({ kind: 'request', disabled: false });
  });

  // TG-106: with no price the button is "Reintentar", so it stays on.
  it('lets the rider retry when there is no price, a delivery too', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false, isDelivery: true, deliveryComplete: false }))
      .toEqual({ kind: 'no_price', disabled: false });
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

  it('keeps a delivery disabled until its form is complete (QA R5-11)', () => {
    expect(bookingCtaState({ ...base, isDelivery: true, deliveryComplete: false })).toEqual({ kind: 'complete_delivery', disabled: true });
    expect(bookingCtaState({ ...base, isDelivery: true, deliveryComplete: true })).toEqual({ kind: 'request', disabled: false });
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
