import { describe, it, expect } from 'vitest';
import {
  requiredDocumentTypes,
  verifiedRequiredDocuments,
  vehicleNeedsPlate,
  type ReviewedDocument,
} from '../vehicleRequirements';

// TG-4: a bicycle is approved with the ID card, the selfie and its photo. The
// other vehicles keep the five documents they always needed.
describe('requiredDocumentTypes', () => {
  it('asks a bicycle for the ID card, the selfie and the photo only', () => {
    expect([...requiredDocumentTypes('bicicleta')]).toEqual(['national_id', 'vehicle_photo', 'selfie']);
  });

  it('keeps the five documents for every other vehicle, and when the type is unknown', () => {
    const five = ['national_id', 'drivers_license', 'vehicle_registration', 'vehicle_photo', 'selfie'];
    for (const type of ['moto', 'triciclo', 'auto', 'confort', null, undefined] as const) {
      expect([...requiredDocumentTypes(type)]).toEqual(five);
    }
  });
});

describe('vehicleNeedsPlate', () => {
  it('is false only for a bicycle', () => {
    expect(vehicleNeedsPlate('bicicleta')).toBe(false);
    for (const type of ['moto', 'triciclo', 'auto', 'confort', null] as const) {
      expect(vehicleNeedsPlate(type)).toBe(true);
    }
  });
});

describe('verifiedRequiredDocuments', () => {
  const doc = (
    document_type: string,
    is_verified: boolean,
    uploaded_at: string,
    verified_at: string | null = is_verified ? uploaded_at : null,
  ): ReviewedDocument => ({ document_type, is_verified, uploaded_at, verified_at });
  const ID = doc('national_id', true, '2026-01-01T00:00:00Z');
  const SELFIE = doc('selfie', true, '2026-01-01T00:00:00Z');
  const MOTO_PHOTO = doc('vehicle_photo', true, '2026-01-01T00:00:00Z');
  // The moto became a bicycle on this date (vehicles.photo_required_since).
  const bicycle = { type: 'bicicleta', photo_required_since: '2026-12-01T00:00:00Z' } as const;

  it('does not approve a bicycle with the photo of the old moto', () => {
    expect(verifiedRequiredDocuments(bicycle, [ID, SELFIE, MOTO_PHOTO])).toEqual(['national_id', 'selfie']);
  });

  it('does not let the old verified photo hide a new one that is pending, in any order', () => {
    const pending = doc('vehicle_photo', false, '2026-12-02T00:00:00Z');
    expect(verifiedRequiredDocuments(bicycle, [ID, SELFIE, pending, MOTO_PHOTO])).not.toContain('vehicle_photo');
    expect(verifiedRequiredDocuments(bicycle, [MOTO_PHOTO, pending, SELFIE, ID])).not.toContain('vehicle_photo');
  });

  it('accepts the new photo once it is verified', () => {
    const verified = doc('vehicle_photo', true, '2026-12-02T00:00:00Z');
    expect(verifiedRequiredDocuments(bicycle, [ID, SELFIE, MOTO_PHOTO, verified])).toEqual([
      'national_id',
      'vehicle_photo',
      'selfie',
    ]);
  });

  it('accepts a photo uploaded just before the change and reviewed after it', () => {
    const photo = doc('vehicle_photo', true, '2026-11-30T23:59:50Z', '2026-12-01T10:00:00Z');
    expect(verifiedRequiredDocuments(bicycle, [photo])).toEqual(['vehicle_photo']);
  });

  it('compares instants, not text: the database writes +00:00 and the app may write Z', () => {
    const verified = doc('vehicle_photo', true, '2026-11-30T20:30:00-04:00'); // 00:30 UTC on Dec 1
    expect(verifiedRequiredDocuments(bicycle, [verified])).toEqual(['vehicle_photo']);
  });

  it('keeps accepting the photo of a vehicle that never changed', () => {
    expect(verifiedRequiredDocuments({ type: 'moto', photo_required_since: null }, [MOTO_PHOTO])).toEqual(['vehicle_photo']);
    expect(verifiedRequiredDocuments({ type: 'moto' }, [MOTO_PHOTO])).toEqual(['vehicle_photo']);
  });

  it('does not count a document the vehicle does not need', () => {
    const license = doc('drivers_license', true, '2026-01-01T00:00:00Z');
    expect(verifiedRequiredDocuments({ type: 'bicicleta' }, [license])).toEqual([]);
  });

  it('counts only the newest document of each type, so a newer pending one hides an older verified one', () => {
    const older = doc('national_id', true, '2026-01-01T00:00:00Z');
    const newer = doc('national_id', false, '2026-02-01T00:00:00Z');
    expect(verifiedRequiredDocuments({ type: 'moto' }, [older, newer])).not.toContain('national_id');
    expect(verifiedRequiredDocuments({ type: 'moto' }, [newer, older])).not.toContain('national_id');
    expect(verifiedRequiredDocuments({ type: 'moto' }, [older])).toContain('national_id');
  });
});
