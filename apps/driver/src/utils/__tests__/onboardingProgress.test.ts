import { describe, expect, it } from 'vitest';
import { hasSubmittedApplication, missingOnboardingStep, vehicleDraftComplete } from '../onboardingProgress';
import { firstErrorKey } from '../../hooks/useFirstErrorReveal';

const personal = { full_name: 'Juan', identity_number: '00010100000', address: 'Calle 23' };
const vehicle = { type: 'moto', plate_number: 'P123456' };
const docs = [{ uploaded: true }, { uploaded: false, optional: true }];

describe('missingOnboardingStep', () => {
  it('starts at personal info when nothing was saved', () => {
    expect(missingOnboardingStep({ personalInfo: { full_name: '', identity_number: '', address: '' }, vehicle: { type: null, plate_number: '' }, documents: [] }))
      .toBe('/onboarding/personal-info');
  });
  it('goes to the vehicle, then documents, then review', () => {
    expect(missingOnboardingStep({ personalInfo: personal, vehicle: { type: null, plate_number: '' }, documents: docs })).toBe('/onboarding/vehicle-info');
    expect(missingOnboardingStep({ personalInfo: personal, vehicle, documents: [{ uploaded: false }] })).toBe('/onboarding/documents');
    expect(missingOnboardingStep({ personalInfo: personal, vehicle, documents: docs })).toBe('/onboarding/review');
  });
});

describe('a bicycle (TG-4)', () => {
  const bicycle = { type: 'bicicleta', plate_number: '' };
  const docs = (uploaded: string[]) =>
    ['national_id', 'selfie', 'drivers_license', 'operating_license', 'vehicle_registration', 'vehicle_photo'].map((t) => ({
      document_type: t, uploaded: uploaded.includes(t), optional: t === 'operating_license',
    }));
  it('needs no plate, license or registration to reach the review', () => {
    expect(missingOnboardingStep({ personalInfo: personal, vehicle: bicycle, documents: docs(['national_id', 'selfie', 'vehicle_photo']) }))
      .toBe('/onboarding/review');
    expect(missingOnboardingStep({ personalInfo: personal, vehicle: bicycle, documents: docs(['national_id', 'selfie']) }))
      .toBe('/onboarding/documents');
  });
  it('still asks a moto for its license and its plate', () => {
    expect(missingOnboardingStep({ personalInfo: personal, vehicle: { type: 'moto', plate_number: '' }, documents: docs([]) })).toBe('/onboarding/vehicle-info');
    expect(missingOnboardingStep({ personalInfo: personal, vehicle, documents: docs(['national_id', 'selfie', 'vehicle_photo']) }))
      .toBe('/onboarding/documents');
  });
  it('is complete with its type; a moto needs make, model, plate and year', () => {
    const empty = { make: '', model: '', plate_number: '', year: '' };
    expect(vehicleDraftComplete({ type: 'bicicleta', ...empty })).toBe(true);
    expect(vehicleDraftComplete({ type: 'moto', ...empty })).toBe(false);
    expect(vehicleDraftComplete({ type: 'moto', make: 'Suzuki', model: 'AX', plate_number: 'P123456', year: '2020' })).toBe(true);
    expect(vehicleDraftComplete({ type: null, ...empty })).toBe(false);
  });
});

describe('hasSubmittedApplication', () => {
  it('is false with no profile or one never sent', () => {
    expect(hasSubmittedApplication(null)).toBe(false);
    expect(hasSubmittedApplication(undefined)).toBe(false);
    expect(hasSubmittedApplication('pending_verification')).toBe(false);
  });
  it('is true once sent, whatever the review said', () => {
    for (const s of ['under_review', 'approved', 'rejected', 'suspended'] as const) {
      expect(hasSubmittedApplication(s)).toBe(true);
    }
  });
});

describe('firstErrorKey', () => {
  it('returns the first field on screen with an error, ignoring empty messages', () => {
    const order = ['a', 'b', 'c'] as const;
    expect(firstErrorKey(order, { c: 'x', b: 'y' })).toBe('b');
    expect(firstErrorKey(order, { a: '', c: 'x' })).toBe('c');
    expect(firstErrorKey(order, {})).toBeNull();
  });
});
