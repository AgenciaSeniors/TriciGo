// ============================================================
// TriciGo — What each vehicle type needs to be registered and approved.
//
// Used by the driver app (sign-up, edit vehicle) and the panel (approval).
// supabase/functions/auto-admin runs on Deno and cannot import this package:
// it keeps a copy in _shared/vehicle-requirements.ts. Keep both in step.
// ============================================================

import type { DocumentType, VehicleType } from '@tricigo/types';

// These rows belong to a particular vehicle, even when it is inactive (00745).
export function isVehicleDocument(type: string): boolean {
  return type === 'vehicle_registration' || type === 'vehicle_photo' || type === 'operating_license';
}

const MOTOR_VEHICLE_DOCUMENTS: readonly DocumentType[] = [
  'national_id',
  'drivers_license',
  'vehicle_registration',
  'vehicle_photo',
  'selfie',
];

// TG-4: a bicycle has no registration and needs no driver's license.
const BICYCLE_DOCUMENTS: readonly DocumentType[] = ['national_id', 'vehicle_photo', 'selfie'];

/** The documents that must be verified before a driver is approved. */
export function requiredDocumentTypes(type: VehicleType | null | undefined): readonly DocumentType[] {
  return type === 'bicicleta' ? BICYCLE_DOCUMENTS : MOTOR_VEHICLE_DOCUMENTS;
}

/** A bicycle has no plate, no year and no passenger seats to ask for. */
export function vehicleNeedsPlate(type: VehicleType | null | undefined): boolean {
  return type !== 'bicicleta';
}

export interface ReviewedVehicle {
  type?: VehicleType | null;
  /** Set by the server when an existing vehicle changes to or from bicycle (00781). */
  photo_required_since?: string | null;
}

export interface ReviewedDocument {
  document_type: string;
  is_verified: boolean;
  uploaded_at: string;
  /** When a person reviewed it. Only the server writes it. */
  verified_at?: string | null;
}

/**
 * Which required documents count as verified for this vehicle.
 *
 * Only the newest document of each type counts: a verified one must not hide
 * a newer one that is still pending. After a change to or from bicycle the
 * vehicle photo must have been reviewed after the change, so the photo of the
 * old moto does not approve the bicycle. The review counts and not the upload:
 * the driver app uploads the new photo just before it saves the vehicle.
 */
export function verifiedRequiredDocuments(
  vehicle: ReviewedVehicle | null | undefined,
  documents: readonly ReviewedDocument[],
): DocumentType[] {
  const newest = new Map<string, ReviewedDocument>();
  for (const document of documents) {
    const current = newest.get(document.document_type);
    if (!current || Date.parse(document.uploaded_at) > Date.parse(current.uploaded_at)) {
      newest.set(document.document_type, document);
    }
  }
  const photoSince = vehicle?.photo_required_since ? Date.parse(vehicle.photo_required_since) : null;
  return requiredDocumentTypes(vehicle?.type).filter((type) => {
    const document = newest.get(type);
    if (!document?.is_verified) return false;
    if (type !== 'vehicle_photo' || photoSince == null) return true;
    return !!document.verified_at && Date.parse(document.verified_at) > photoSince;
  });
}
