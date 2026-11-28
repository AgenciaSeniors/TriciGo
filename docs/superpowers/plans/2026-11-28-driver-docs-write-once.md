# Driver documents that cannot be replaced after review (TG-25)

## Problem

A `driver_documents` row names a file by `storage_path`. If that file can be rewritten after
an admin reviewed the row, the panel shows a document nobody reviewed behind an unchanged row.
Measured on 2026-09-27: 10 approved documents of 4 drivers had their file replaced after review
(8 to 12 July).

Step 1 shipped on 2026-10-14 (#1156): `driverService.uploadDocument` uploads to
`driver-docs/<id>/<type>/<Date.now()>-<name>`, so the app never reuses a path on purpose. Step 2
was getting that version onto phones (1.8.1). Two ways to rewrite a reviewed file remained:

1. **`storage-upload` obeys the caller's `upsert` under `driver-docs/`.** Any app that reuses a
   path (versions before the unique names, or a crafted request) rewrites the file.
2. **The Storage policy `driver_documents_update` (00118, redone in 00210).** Since October the
   Storage service accepts the drivers' ES256 sessions, so a driver can `upsert` straight against
   the Storage API, without the Edge Function, and rewrite any file in their own folder. The rule
   in step 1 alone would not close this.

## Rule

Under `driver-documents/driver-docs/`, a path that a `driver_documents` row points at is never
rewritten by a client:

- `storage-upload` looks the path up in `driver_documents` before uploading. If a row points at
  it and the caller is not a platform admin (`admin`, `super_admin`), it answers
  **409 `document_locked`** and uploads nothing. The `upsert` flag doesn't matter: a row on a path
  whose object went missing is also refused, because the new file would show up behind the
  reviewed row.
- A path with no row keeps the caller's `upsert`. That is what `uploadFileFromUri`'s same-path
  retry needs: it uploads, may time out after the object landed, retries the same path, and only
  then inserts the row.
- Operators don't get past the rule: the panel uploads under a new name every time
  (`onboarding.service.addDocument`), so they never need to rewrite.
- The service role writes to Storage directly and never goes through this function.
- The lookup runs after the per-bucket authorization, so a caller who may not write the folder
  learns nothing about which paths exist. A failed lookup answers 503 `db_error` and uploads
  nothing.
- `selfie-checks/` and `fleet-docs/` are unchanged (fleet-docs is already write-once).

Migration **00709**:

1. Drops `driver_documents_update` on `storage.objects`. No client writes this bucket directly;
   every upload goes through `storage-upload` with the service role (measured 2026-10-07: no
   direct uploads). The INSERT policy stays: a direct INSERT cannot overwrite an existing object.
   It aborts if any permissive UPDATE, DELETE or ALL policy on `storage.objects` still reaches the
   bucket for `anon`, `authenticated` or `public`, or if one doesn't name a bucket at all.
2. Reopens every approved document whose file changed after its review. Two signals, either one
   counts:
   - another row with the same path was uploaded after the review (the query in CLAUDE.md);
   - the Storage object was updated after the review.

   A reopened document goes back to `is_verified = false`, `verified_by` and `verified_at` NULL,
   with no rejection, so the panel shows it as pending. It leaves one `admin_actions` row per
   document (`reopen_document`, as the platform account, with the old review in `old_values`).
   The driver's status does not change, and no dispatch gate reads `driver_documents`. The pass is
   idempotent: once an admin reviews the document again, `verified_at` is after both signals.

## Client

`uploadFileFromUri` turns the 409 `document_locked` into `AppError('DOCUMENT_LOCKED', 409)` with a
Spanish message and doesn't retry it. Installed apps show the function's `reason` text, which
tells the driver to update the app and upload again.

## Tests

- `supabase/functions/_shared/driver-docs.test.ts`: the rule on its own.
- `supabase/functions/storage-upload/index.test.ts`: the real handler with supabase-js mocked:
  - a path with a row gets 409, with no upload;
  - a new path is uploaded with upsert;
  - a retry of a path with no row is uploaded with upsert;
  - an admin passes;
  - an operator gets 409;
  - a failed lookup gets 503;
  - other buckets don't run the lookup.
- `packages/api` test of `uploadFileFromUri`: the 409 becomes `DOCUMENT_LOCKED` and isn't retried.
- `supabase/tests/00709/run.sh`, run as `authenticated` under RLS:
  - a driver's direct upsert of their own file works before the migration and fails after it;
  - only the right documents are reopened;
  - the migration applies twice.

## Rollout (each step with Eduardo's OK)

1. Read prod (local session): the live policies on `storage.objects`, the driver app versions
   still in use, uploads since 14/10 without a unique name, and the documents to reopen.
2. Rehearse 00709 in prod in a block that rolls back.
3. Cross-review (touches access and edge-functions).
4. Deploy `storage-upload` from an LF export of the git tree
   (`npx supabase@2.122.0 functions deploy storage-upload --use-api`, `verify_jwt = false`).
5. Apply 00709 (it has a `DROP POLICY`, so most likely through the SQL Editor). Hand Eduardo the
   list of drivers whose documents went back to pending.
6. Merge.
