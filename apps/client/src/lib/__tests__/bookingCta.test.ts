import { describe, expect, it } from 'vitest';
import { bookingCtaState, isDeliveryDraftComplete } from '../bookingCta';

const complete = {
  packageDescription: 'Una caja de zapatos',
  recipientName: 'Ana',
  recipientPhone: '55551234',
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

  it('asks for the places only while one is missing', () => {
    expect(bookingCtaState({ ...base, hasPickup: false, hasEstimate: false })).toEqual({ kind: 'select_locations', disabled: true });
    expect(bookingCtaState({ ...base, hasDropoff: false, hasEstimate: false })).toEqual({ kind: 'select_locations', disabled: true });
  });

  it('says it is calculating while the price is on its way', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false, estimating: true })).toEqual({ kind: 'calculating', disabled: true });
  });

  it('does not ask for places that are already chosen when there is no price (QA R5-05)', () => {
    expect(bookingCtaState({ ...base, hasEstimate: false })).toEqual({ kind: 'no_price', disabled: true });
  });

  it('keeps a delivery disabled until its form is complete (QA R5-11)', () => {
    expect(bookingCtaState({ ...base, isDelivery: true, deliveryComplete: false })).toEqual({ kind: 'complete_delivery', disabled: true });
    expect(bookingCtaState({ ...base, isDelivery: true, deliveryComplete: true })).toEqual({ kind: 'request', disabled: false });
  });
});
