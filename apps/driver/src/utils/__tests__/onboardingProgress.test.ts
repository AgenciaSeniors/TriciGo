import { describe, expect, it } from 'vitest';
import { hasSubmittedApplication, missingOnboardingStep } from '../onboardingProgress';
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
