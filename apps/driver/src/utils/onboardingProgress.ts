import type { DocumentType, DriverStatus } from '@tricigo/types';

export const DOC_LABELS: Record<DocumentType, string> = {
  national_id: 'onboarding.national_id',
  drivers_license: 'onboarding.drivers_license',
  vehicle_registration: 'onboarding.vehicle_registration',
  selfie: 'onboarding.selfie',
  vehicle_photo: 'onboarding.vehicle_photo',
  operating_license: 'onboarding.operating_license',
};

export type OnboardingStepRoute =
  | '/onboarding/personal-info'
  | '/onboarding/vehicle-info'
  | '/onboarding/documents'
  | '/onboarding/review';

/** The parts of the onboarding draft that say how far the driver got. */
export interface OnboardingDraftProgress {
  personalInfo: { full_name: string; identity_number: string; address: string };
  vehicle: { type: string | null; plate_number: string };
  documents: { uploaded: boolean; optional?: boolean }[];
}

/**
 * The first onboarding step that is still missing, from the in-memory draft.
 * Each step only saves its draft when its "Siguiente" passes validation, so a
 * filled field means the step was completed.
 */
export function missingOnboardingStep(draft: OnboardingDraftProgress): OnboardingStepRoute {
  const p = draft.personalInfo;
  if (!p.full_name || !p.identity_number || !p.address) return '/onboarding/personal-info';
  if (!draft.vehicle.type || !draft.vehicle.plate_number) return '/onboarding/vehicle-info';
  if (draft.documents.some((d) => !d.optional && !d.uploaded)) return '/onboarding/documents';
  return '/onboarding/review';
}

/**
 * TG-72: the waiting screen ("Estamos revisando tu solicitud") is only for a
 * driver who sent the application. No profile yet, or a profile still in
 * `pending_verification`, means nothing was sent.
 */
export function hasSubmittedApplication(status: DriverStatus | null | undefined): boolean {
  return !!status && status !== 'pending_verification';
}
