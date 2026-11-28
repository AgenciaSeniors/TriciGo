// ============================================================
// Driver documents: a file a driver_documents row points at is never rewritten.
//
// storage-upload writes driver documents into the private 'driver-documents' bucket at
//   driver-docs/{driver_profiles.id}/{document_type}/{file}
// with the service-role key. A driver_documents row names its file by storage_path, and the
// admin reviews the row by looking at that file.
//
// WHY (TG-25): the function obeyed the caller's upsert flag, and until 2026-10-14 the app
// uploaded under the gallery file name. Re-uploading the same photo rewrote the file behind a
// row the admin had already approved: on 2026-09-27, 10 approved documents of 4 drivers had a
// file nobody reviewed. The app has used a new name per upload since #1156, so it never reuses
// a path on purpose. This rule makes the server refuse it anyway.
//
//  - A path a row points at is refused, whatever the upsert flag says: rewriting it, or
//    creating it again after its object went missing, shows a new file behind the row.
//  - A path with no row keeps the caller's flag. uploadFileFromUri retries once with the same
//    path after a timeout, and the row is inserted only after the upload returns, so the retry
//    has to be able to rewrite what its first attempt saved.
//  - A platform admin passes. Operators don't: the panel uploads under a new name every time
//    (onboarding.service.addDocument), so they never need to rewrite.
//  - selfie-checks/ and fleet-docs/ (see fleet-docs.ts) are not looked at here.
//
// The Storage policies driver_documents_update and driver_documents_insert let a driver do the
// same through the Storage API directly; migration 00709 drops them. The path this compares is
// the exact key Storage writes: storage-upload accepts only paths the request URL cannot rewrite
// (storage-path.ts), or `<reviewed key>?x=1` would reach the reviewed file and miss the lookup.
//
// Pure module with no remote imports, so packages/api's vitest runs its test unmodified. The
// function supplies the database lookups.
// ============================================================

export const DRIVER_DOCS_PREFIX = 'driver-docs';

/**
 * What the installed apps print after the error code. They show "document_locked: <this>", and
 * the ones that reuse a path are the versions from before the unique names, so the fix is to
 * update the app.
 */
export const DOCUMENT_LOCKED_REASON =
  'Este archivo ya está registrado y no se puede reemplazar. Actualiza la app y vuelve a subir el documento.';

export interface DriverDocLookups {
  /** Whether a driver_documents row has exactly this storage_path. */
  documentAt(path: string): Promise<boolean>;
  /** Whether the caller is a platform admin (admin or super_admin). */
  isAdmin(): Promise<boolean>;
}

/** allowed: upload. document_locked: a row points at the path, so it stays as it is. */
export type DriverDocVerdict = 'allowed' | 'document_locked';

/**
 * Decide whether this upload may write the path. Call it only once the caller is known to be
 * allowed in the folder: the answer says whether a row exists. A failed lookup rejects, and no
 * upload happens.
 */
export async function checkDriverDocReplace(
  bucket: string,
  segs: string[],
  path: string,
  lookups: DriverDocLookups,
): Promise<DriverDocVerdict> {
  if (bucket !== 'driver-documents' || segs[0] !== DRIVER_DOCS_PREFIX) return 'allowed';
  if (!(await lookups.documentAt(path))) return 'allowed';
  return (await lookups.isAdmin()) ? 'allowed' : 'document_locked';
}
