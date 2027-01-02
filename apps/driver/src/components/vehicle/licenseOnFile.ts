import type { DriverDocument } from '@tricigo/types';

/**
 * Whether the driver's newest driver's license stands: there is one and it was not rejected. The
 * newest by upload, as the reviewer's card shows it (00745) and as ops_review_vehicle reads it
 * (00782): an older license does not stand in for a newer one that was rejected.
 */
export function newestLicenseStands(
  docs: Pick<DriverDocument, 'id' | 'document_type' | 'uploaded_at' | 'rejection_reason'>[],
): boolean {
  const newest = docs
    .filter((d) => d.document_type === 'drivers_license')
    .sort((a, b) => (a.uploaded_at < b.uploaded_at ? 1 : a.uploaded_at > b.uploaded_at ? -1 : a.id < b.id ? 1 : -1))[0];
  return !!newest && !newest.rejection_reason;
}
