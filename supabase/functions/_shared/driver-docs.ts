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
//  - Every upload under driver-docs/ is create-only, whatever upsert flag the caller sent: Storage
//    itself refuses a key that is taken. The lookup above runs before the upload, so on its own
//    it cannot stop an upload that passed it while another one was still running: a slow upload
//    that saw no row would land on top of a file registered and reviewed meanwhile (cross-review
//    B1, reproduced with the real handler). Create-only closes that, because Storage decides at
//    the moment the object is written.
//  - A taken key is answered from the rows: with a row, 409 document_locked (nothing was written);
//    without one, it is uploadFileFromUri's same-path retry finding what its first attempt saved
//    (the row is inserted only after the upload returns), and the upload counts as done. That
//    object can no longer be rewritten, so the row the app inserts next points at a file that
//    stays what the admin will see.
//  - A platform admin passes the lookup, so an admin can put back an object that went missing
//    behind a row, but not rewrite one that is there. Operators don't pass: the panel uploads
//    under a new name every time (onboarding.service.addDocument).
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

/** Whether this upload writes a driver document key (bucket driver-documents, driver-docs/...). */
export function isDriverDocKey(bucket: string, segs: string[]): boolean {
  return bucket === 'driver-documents' && segs[0] === DRIVER_DOCS_PREFIX;
}

/**
 * Whether Storage refused an upload because an object already has its key (upload without
 * upsert). storage-js puts the HTTP status in `status` and the body's code in `statusCode`;
 * Storage has answered a taken key with HTTP 409, and with HTTP 400 and statusCode "409", so
 * either counts, and so does its message.
 */
export function isStorageDuplicate(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; statusCode?: unknown; message?: unknown };
  return (
    e.status === 409 ||
    String(e.statusCode) === '409' ||
    (typeof e.message === 'string' && /already exists/i.test(e.message))
  );
}

/**
 * The answer for a driver document whose key Storage found taken. Nothing was written either way.
 * existing: no row points at the key yet, so this is the same-path retry of an upload whose first
 * attempt landed; the caller answers success. document_locked: a row points at the key.
 */
export async function driverDocTakenVerdict(
  path: string,
  lookups: Pick<DriverDocLookups, 'documentAt'>,
): Promise<'existing' | 'document_locked'> {
  return (await lookups.documentAt(path)) ? 'document_locked' : 'existing';
}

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
  if (!isDriverDocKey(bucket, segs)) return 'allowed';
  if (!(await lookups.documentAt(path))) return 'allowed';
  return (await lookups.isAdmin()) ? 'allowed' : 'document_locked';
}
