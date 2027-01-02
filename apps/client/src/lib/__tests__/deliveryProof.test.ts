import { describe, expect, it, vi } from 'vitest';
import { deliveryProofRows, loadDeliveryProof } from '../deliveryProof';

// Cross-review R1-02: the proof of delivery at the end of the ride and in the detail had no
// behaviour test. These cover what it shows and that a failed read leaves the screen usable.

const fmt = (iso: string) => `T(${iso})`;
const full = {
  recipient_name: 'QA Destinatario',
  delivery_otp_validated_at: '2026-11-23T17:21:35.236Z',
  delivery_photo_url: 'https://lqaufszburqvlslpcuac.supabase.co/storage/v1/object/public/delivery-photos/r/1.jpg',
};

describe('deliveryProofRows', () => {
  it('shows the recipient, the time the code was confirmed and the photo', () => {
    expect(deliveryProofRows(full, fmt)).toEqual({
      recipient: 'QA Destinatario',
      confirmedAt: 'T(2026-11-23T17:21:35.236Z)',
      photoUrl: full.delivery_photo_url,
    });
  });

  it('drops a blank recipient name instead of showing "Entregado a "', () => {
    expect(deliveryProofRows({ ...full, recipient_name: '   ' }, fmt).recipient).toBeNull();
  });

  it('trims the recipient name', () => {
    expect(deliveryProofRows({ ...full, recipient_name: '  Ana  ' }, fmt).recipient).toBe('Ana');
  });

  it('leaves out the time when the code was never confirmed', () => {
    expect(deliveryProofRows({ ...full, delivery_otp_validated_at: null }, fmt).confirmedAt).toBeNull();
  });

  it('leaves out the photo when there is none', () => {
    expect(deliveryProofRows({ ...full, delivery_photo_url: null }, fmt).photoUrl).toBeNull();
    expect(deliveryProofRows({ ...full, delivery_photo_url: '  ' }, fmt).photoUrl).toBeNull();
  });

  it('says whether there is anything to show', () => {
    const empty = { recipient_name: '', delivery_otp_validated_at: null, delivery_photo_url: null };
    expect(deliveryProofRows(empty, fmt)).toEqual({ recipient: null, confirmedAt: null, photoUrl: null });
  });
});

describe('loadDeliveryProof', () => {
  it('does not read anything for a passenger ride', async () => {
    const getDetails = vi.fn(async () => full);
    await expect(loadDeliveryProof('ride-1', false, getDetails)).resolves.toBeNull();
    expect(getDetails).not.toHaveBeenCalled();
  });

  it('does not read anything without a ride', async () => {
    const getDetails = vi.fn(async () => full);
    await expect(loadDeliveryProof(undefined, true, getDetails)).resolves.toBeNull();
    expect(getDetails).not.toHaveBeenCalled();
  });

  it('returns the details of a delivery', async () => {
    const getDetails = vi.fn(async () => full);
    await expect(loadDeliveryProof('ride-1', true, getDetails)).resolves.toBe(full);
    expect(getDetails).toHaveBeenCalledWith('ride-1');
  });

  it('returns null when the read fails, so the end of the ride still works', async () => {
    const getDetails = vi.fn(async () => {
      throw new Error('network');
    });
    await expect(loadDeliveryProof('ride-1', true, getDetails)).resolves.toBeNull();
  });
});
