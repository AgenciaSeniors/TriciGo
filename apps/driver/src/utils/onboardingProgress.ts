import type { DocumentType, DriverStatus, VehicleType } from '@tricigo/types';
import { requiredDocumentTypes, vehicleNeedsPlate } from '@tricigo/utils';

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
  documents: { uploaded: boolean; optional?: boolean; document_type?: string }[];
}

/** The vehicle step's draft, as the review checks it before it registers the vehicle. */
export interface VehicleDraft {
  type: string | null;
  make: string;
  model: string;
  plate_number: string;
  year: string;
}

/**
 * Whether the vehicle step is complete for its type (TG-4): a bicycle has no make, model, plate or
 * year to ask for, so it is complete with its type. The same rule as the vehicle form.
 */
export function vehicleDraftComplete(v: VehicleDraft): boolean {
  if (!v.type) return false;
  if (!vehicleNeedsPlate(v.type as VehicleType)) return true;
  return !!(v.make.trim() && v.model.trim() && v.plate_number.trim() && v.year.trim());
}

/**
 * The first onboarding step that is still missing, from the in-memory draft.
 * Each step only saves its draft when its "Siguiente" passes validation, so a
 * filled field means the step was completed.
 */
export function missingOnboardingStep(draft: OnboardingDraftProgress): OnboardingStepRoute {
  const p = draft.personalInfo;
  if (!p.full_name || !p.identity_number || !p.address) return '/onboarding/personal-info';
  const type = draft.vehicle.type as VehicleType | null;
  if (!type || (vehicleNeedsPlate(type) && !draft.vehicle.plate_number)) return '/onboarding/vehicle-info';
  // Only the documents this vehicle needs: a bicycle has no license or registration (TG-4).
  const required = requiredDocumentTypes(type) as readonly string[];
  const needed = draft.documents.filter((d) => (d.document_type ? required.includes(d.document_type) : !d.optional));
  if (needed.some((d) => !d.uploaded)) return '/onboarding/documents';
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
