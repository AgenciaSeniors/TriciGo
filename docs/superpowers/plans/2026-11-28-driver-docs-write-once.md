# Driver documents that cannot be replaced after review (TG-25)

## Problem

A `driver_documents` row names a file by `storage_path`. If that file can be rewritten after
an admin reviewed the row, the panel shows a document nobody reviewed behind an unchanged row.
Measured on 2026-09-27: 10 approved documents of 4 drivers had their file replaced after review
(8 to 12 July).

Step 1 shipped on 2026-10-14 (#1156, in 1.7.3): `driverService.uploadDocument` uploads to
`driver-docs/<id>/<type>/<Date.now()>-<name>`, so the app never reuses a path on purpose. Three
ways to rewrite a reviewed file remained:

1. **`storage-upload` obeys the caller's `upsert` under `driver-docs/`.** Any app that reuses a
   path (versions before 1.7.3, or a crafted request) rewrites the file.
2. **The Storage policies `driver_documents_update` and `driver_documents_insert` (00118, 00210).**
   Since October the Storage service accepts the drivers' ES256 sessions, so a driver can `upsert`
   straight against the Storage API, without the Edge Function, and rewrite any file in their own
   folder (or recreate a reviewed key whose object went missing).
3. **The URL rewrites the path** (found in the review, P0 on master). storage-js 2.108.2 pastes the
   path into the request URL unencoded, and the URL parser deletes tabs and newlines, strips
   trailing spaces, resolves `.`/`..` and cuts at `?`/`#`. `<own folder>/.<TAB>./<someone else>/…`
   passed the old `..` check and wrote into another user's folder (another driver's documents,
   another person's public avatar). `<reviewed key>?x=1` would also miss the row lookup and reach
   the reviewed file.

## Rule

- **Canonical keys only** (`_shared/storage-path.ts`, every bucket): `storage-upload` refuses with
  400 `invalid_path` a path with `\`, `%`, `?`, `#`, a control character, `..` anywhere, an empty
  or `.` segment, a segment with whitespace at an edge, or anything else the URL parser would
  change (it builds the URL like storage-js and compares). Everything after authorizes and looks
  up that exact string.
- **Under `driver-documents/driver-docs/`**, a path that a `driver_documents` row points at is
  never rewritten by a client (`_shared/driver-docs.ts`):
  - the function looks the path up before uploading; if a row points at it and the caller is not
    a platform admin (`admin`, `super_admin`), it answers **409 `document_locked`** and uploads
    nothing, whatever the `upsert` flag says;
  - every upload under `driver-docs/` goes to Storage without `upsert`, whatever the caller sent,
    so Storage refuses a taken key at the moment it writes. The lookup runs before the upload and
    cannot stop, on its own, an upload that passed it while another one of the same key was still
    running (cross-review B1). A taken key is answered from the rows: with a row, 409
    `document_locked`; without one it is `uploadFileFromUri`'s same-path retry finding what its
    first attempt saved (the row is inserted after the upload returns), answered 200
    `{ ok, existing: true }` with nothing written;
  - a platform admin passes the lookup: it can put back an object missing behind a row, never
    replace one that is there;
  - operators don't pass: the panel uploads under a new name every time;
  - the lookup runs after the per-bucket authorization, so a caller who may not write the folder
    learns nothing; a failed lookup answers 503 `db_error` and uploads nothing.
- `selfie-checks/` and `fleet-docs/` keep their rules (fleet-docs is write-once already).

## Client

- `uploadFileFromUri` turns the 409 `document_locked` into `AppError('DOCUMENT_LOCKED', 409)` with
  a Spanish message and doesn't retry it. The driver's documents screens show
  `common:errors.document_locked` in the app's language (`documentUploadErrorMessage`, cross-review
  R2). Installed apps print the function's `reason`, which tells the driver to update the app.
- `storageSafeFileName` cleans the file part of every key the services build from a picker's name
  (driver documents, selfies, fleet licences, the panel's extension), so a real name with `#`, `?`
  or edge spaces gets a valid key instead of the new 400. The rows keep the original name.

## Migration 00709

1. Reopens every approved document whose file was uploaded again after its review: another row on
   the same `storage_path` was uploaded after it, and no row on that path was approved after the
   last such upload. `storage.objects.updated_at` is not a signal: Storage moves it on any UPDATE
   of the row, a housekeeping backfill included. A reopened document goes back to pending as a new
   upload (no review, rejection, notes or scores), with one `admin_actions` row
   (`reopen_document`, as the platform account, with the old review). The UPDATE re-checks the
   review it saw, so one committed meanwhile is kept. More than 25 at once aborts.
2. Drops `driver_documents_update` and `driver_documents_insert` on `storage.objects`. No client
   writes this bucket directly (measured 2026-10-07). Reading stays.
3. Aborts if any permissive INSERT, UPDATE, DELETE or ALL policy for `anon`, `authenticated` or
   `public` on `storage.objects` is not exactly one of the known policies of other buckets: same
   command, same roles and the same md5 of `qual || '|' || with_check` (read from production on
   2026-12-03, with `search_path = public`). Each starts with `bucket_id = '<its bucket>' AND`.
   Finding the bucket in the text was not enough: `bucket_id = 'avatars' OR owner = auth.uid()`
   names only avatars and reaches every bucket (cross-review R1).

The driver's status does not change, and no dispatch gate reads `driver_documents`. The panel's
"Aprobar" stays disabled while a required document is pending, so a reopened driver who goes back
to review later needs the documents reviewed first.

## Tests

- `_shared/storage-path.test.ts`: the canonical-key rule, every spelling.
- `_shared/driver-docs.test.ts`: the lock rule on its own.
- `storage-upload/index.test.ts`, the real handler with supabase-js mocked like postgrest-js
  (`limit`, `maybeSingle` with PGRST116):
  - 409 on a path with one row or two;
  - a new path goes up without upsert, whatever the app sent; the same-path retry gets 200
    `existing` and keeps what the first attempt saved (Storage answering 409 or 400/"409");
  - two uploads of the same key: the slower one, released after the faster one was registered,
    gets 409 and the registered file stays (cross-review B1);
  - admin puts back a missing object but gets 409 on one that is there; operator gets 409;
  - 503 on a failed lookup;
  - 400 for each spelling of the reviewed key and for `.<TAB>.` out of the folder (driver documents
    and avatars).
- `packages/api`: the 409 becomes `DOCUMENT_LOCKED` and isn't retried; `storageSafeFileName`; the
  key `uploadDocument` builds from a messy name.
- `supabase/tests/00709/run.sh`, as `authenticated` under RLS:
  - a driver's direct upsert, rename, INSERT (new, onto the key, or recreating a missing key)
    works before the migration and fails after it;
  - exactly the right documents are reopened, once;
  - negative tests of every check, a two-session race, and a CRLF copy.

## Rollout (each step with Eduardo's OK)

1. Read prod (local session): the live policies on `storage.objects`, the triggers on
   `driver_documents`, the driver app versions still in use, uploads since 14/10 without a unique
   name, rows whose `storage_path` is not canonical, and the documents 00709 would reopen.
2. Cross-review (access, dispatch, edge-functions, schema).
3. Deploy `storage-upload` first: it also closes the cross-folder write that is live today. From an
   LF export of the git tree (`npx supabase@2.122.0 functions deploy storage-upload --use-api`,
   `verify_jwt = false`). By MCP, the bundle is `index.ts` and `_shared/{service-key,fleet-docs,
   panel-roles,driver-docs,storage-path}.ts`. The function and 00709 can go in either order.
4. Rehearse 00709 in prod in a block that rolls back, and apply it. It has `DROP POLICY`, so both
   go through the SQL Editor. Hand Eduardo the list of drivers whose documents went back to pending.
5. Merge.
