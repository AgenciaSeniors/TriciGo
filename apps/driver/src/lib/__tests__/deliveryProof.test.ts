import { describe, expect, it } from 'vitest';
import { deliveryProofProgress } from '../deliveryProof';

const none = { pickupUploaded: false, deliveryUploaded: false };

describe('deliveryProofProgress', () => {
  it('nothing done on a fresh cargo ride', () => {
    expect(deliveryProofProgress({ pickup_photo_url: null, delivery_photo_url: null, delivery_otp_validated_at: null }, none))
      .toEqual({ pickupDone: false, deliveryDone: false, otpValidated: false });
  });

  it('a pickup photo already on the server is not asked for again', () => {
    expect(deliveryProofProgress({ pickup_photo_url: 'https://x/pickup.jpg' }, none).pickupDone).toBe(true);
  });

  it('a code validated on the server lets the sheet start at the photo', () => {
    const p = deliveryProofProgress({ delivery_otp_validated_at: '2026-12-04T20:00:00Z' }, none);
    expect(p.otpValidated).toBe(true);
    expect(p.deliveryDone).toBe(false);
  });

  it('the delivery counts as done only with the photo and the validated code', () => {
    expect(deliveryProofProgress({ delivery_photo_url: 'https://x/d.jpg' }, none).deliveryDone).toBe(false);
    expect(
      deliveryProofProgress({ delivery_photo_url: 'https://x/d.jpg', delivery_otp_validated_at: '2026-12-04T20:00:00Z' }, none)
        .deliveryDone,
    ).toBe(true);
  });

  it("this screen's own uploads count before the row is read again", () => {
    expect(deliveryProofProgress(null, { pickupUploaded: true, deliveryUploaded: true }))
      .toEqual({ pickupDone: true, deliveryDone: true, otpValidated: false });
  });

  it('a row that has not loaded yet changes nothing', () => {
    expect(deliveryProofProgress(undefined, none)).toEqual({ pickupDone: false, deliveryDone: false, otpValidated: false });
  });
});
