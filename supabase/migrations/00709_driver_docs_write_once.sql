-- 00709_driver_docs_write_once.sql
--
-- TG-25: a driver document stays the file the admin reviewed.
--
-- A driver_documents row names its file by storage_path, and the admin reviews the row by looking
-- at that file. Until 2026-10-14 the driver app uploaded under the gallery file name with upsert,
-- so uploading the same photo again rewrote the file behind a row already approved. Measured on
-- 2026-09-27: 10 approved documents of 4 drivers had a file nobody reviewed.
--
-- Since #1156 the app uploads under a new name each time, and since TG-25 the storage-upload Edge
-- Function refuses a driver-docs/ path a row points at (409 document_locked,
-- supabase/functions/_shared/driver-docs.ts) and any path the request URL would rewrite
-- (_shared/storage-path.ts). This migration closes what is left and cleans up:
--
-- 1. Reopens every approved document whose file was rewritten after its review: another row with
--    the same storage_path was uploaded after it (the app inserted a row for the re-upload that
--    rewrote the file; the query in CLAUDE.md), and no row on that path was approved after the
--    last such re-upload (if one was, an admin already looked at the file it shows now).
--    storage.objects.updated_at is deliberately not a signal: Storage moves it on any UPDATE of the
--    row, a housekeeping backfill included, so it could reopen documents nobody changed.
--    Reopened means pending, as a new upload: no review, no rejection, no notes or scores. Each one
--    leaves an admin_actions row (reopen_document, as the platform account) with the review it had.
--    The driver's status does not change and nothing is sent: no dispatch gate reads
--    driver_documents, and the review guard and the MIME trigger let a write without a session
--    through. More than 25 at once means the data is not what was measured, and the migration
--    stops instead of reopening them.
--
-- 2. Drops the Storage policies driver_documents_update and driver_documents_insert. Since October
--    the Storage service accepts the drivers' ES256 sessions, so with them a driver could upsert
--    (or recreate a missing reviewed key) straight against the Storage API, without the Edge
--    Function's checks. No client writes this bucket directly: every upload goes through
--    storage-upload with the service role (measured 2026-10-07). Reading stays
--    (driver_documents_select, and the operator's from 00668).
--
-- 3. Checks that no other policy lets a client write in storage.objects except the known ones of
--    other buckets, listed by name. Checking the policy text is not enough: bucket_id <> 'avatars'
--    reaches driver-documents and names no driver-documents.
--
-- Rehearsal: supabase/tests/00709/run.sh.

-- 1. Reopen. Before the DROPs: those take an exclusive lock on storage.objects, held until the
--    commit, so they go last and only catalog checks run after them.
DO $reopen$
DECLARE
  v_n integer;
BEGIN
  WITH last_upload AS (
    SELECT storage_path, max(uploaded_at) AS at
      FROM public.driver_documents
     GROUP BY storage_path
  ),
  changed AS (
    SELECT v.id, v.driver_id, v.document_type, v.storage_path, v.verified_by, v.verified_at,
           v.rejection_reason, v.verification_notes, v.face_match_score, v.liveness_passed
      FROM public.driver_documents v
      JOIN last_upload lu ON lu.storage_path = v.storage_path
     WHERE v.is_verified
       -- a later row on the same path: the file was uploaded again after this review
       AND lu.at > coalesce(v.verified_at, v.uploaded_at)
       -- and nobody approved a row on that path after the last upload
       AND NOT EXISTS (
         SELECT 1 FROM public.driver_documents r
          WHERE r.storage_path = v.storage_path
            AND r.is_verified
            AND r.verified_at >= lu.at
       )
  ),
  reopened AS (
    UPDATE public.driver_documents d
       SET is_verified = false,
           verified_by = NULL,
           verified_at = NULL,
           rejection_reason = NULL,
           verification_notes = NULL,
           face_match_score = NULL,
           liveness_passed = NULL
      FROM changed c
     WHERE d.id = c.id
       -- A review committed while this waited on the row lock is not undone.
       AND d.is_verified
       AND d.verified_at IS NOT DISTINCT FROM c.verified_at
       AND d.verified_by IS NOT DISTINCT FROM c.verified_by
    RETURNING c.*
  )
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  SELECT '00000000-0000-0000-0000-000000000001'::uuid,
         'reopen_document',
         'driver_document',
         r.id::text,
         jsonb_build_object('is_verified', true, 'verified_by', r.verified_by, 'verified_at', r.verified_at,
                            'rejection_reason', r.rejection_reason, 'verification_notes', r.verification_notes,
                            'face_match_score', r.face_match_score, 'liveness_passed', r.liveness_passed),
         jsonb_build_object('is_verified', false, 'driver_id', r.driver_id,
                            'document_type', r.document_type, 'storage_path', r.storage_path),
         '00709 (TG-25): el archivo cambió después de la revisión'
    FROM reopened r;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n > 25 THEN
    RAISE EXCEPTION '00709: would reopen % documents, more than the 25 expected: check the data first', v_n;
  END IF;
END
$reopen$;

-- 2. No client writes in the bucket. A short lock wait: if an upload holds storage.objects, the
--    migration fails and is run again, instead of queueing every Storage request behind it.
SET lock_timeout = '5s';
DROP POLICY IF EXISTS driver_documents_update ON storage.objects;
DROP POLICY IF EXISTS driver_documents_insert ON storage.objects;
RESET lock_timeout;

-- 3. Checks -----------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_bad  text;
  v_path text := current_setting('search_path');
BEGIN
  -- Every policy that lets a client (anon, authenticated, public) write in storage.objects must be
  -- one of these, exactly: same command, same roles and the same USING and WITH CHECK, compared by
  -- md5(qual || '|' || with_check) as pg_policies prints them. Each one starts with
  -- `bucket_id = '<its bucket>' AND`, so none reaches driver-documents. Finding the bucket somewhere
  -- in the text was not enough: `bucket_id = 'avatars' OR owner = auth.uid()` names only avatars
  -- and reaches every bucket (cross-review R1). The definitions are the ones production had on
  -- 2026-12-03, except "Users can delete own avatar", which is 00025's (production no longer has
  -- it). A changed or new policy is reviewed and added here on purpose.
  --
  -- pg_policies qualifies a name by the search_path, so the comparison runs with search_path =
  -- public, the one the hashes were read with.
  PERFORM set_config('search_path', 'public', true);
  WITH known(policyname, cmd, roles, def_md5) AS (
    VALUES ('Users can upload own avatar',    'INSERT', '{authenticated}', '1274f9b51b102c13a8e67f634d6a3ed5'),
           ('Users can update own avatar',    'UPDATE', '{authenticated}', '261757452f26e7c3442d8ca877b73f50'),
           ('Users can delete own avatar',    'DELETE', '{public}',        '0d004febf33e05229f884642959ba4bc'),
           ('receipts_service_write',         'INSERT', '{public}',        'b8c56f618d438238681bec27294f1da4'),
           ('driver_contracts_service_write', 'INSERT', '{public}',        '62196a4f810e684e9673a2b575bf51c4'),
           ('delivery_photos_insert',         'INSERT', '{authenticated}', 'd3f290ca6dcafe7853bfd50a501e0f8a'),
           ('delivery_photos_update',         'UPDATE', '{authenticated}', '6d1def346f7eb3bca265d56d1f1112aa'),
           ('dispute_evidence_insert',        'INSERT', '{authenticated}', '471e15fe3eb9a9bc8946075f71762401')
  )
  SELECT string_agg(p.policyname || ' (' || p.cmd || ')', ', ' ORDER BY p.policyname)
    INTO v_bad
    FROM pg_policies p
    LEFT JOIN known k
      ON k.policyname = p.policyname AND k.cmd = p.cmd AND k.roles = p.roles::text
     AND k.def_md5 = md5(coalesce(p.qual, '') || '|' || coalesce(p.with_check, ''))
   WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
     AND p.permissive = 'PERMISSIVE'
     AND p.cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
     AND p.roles && ARRAY['anon', 'authenticated', 'public']::name[]
     AND k.policyname IS NULL;
  PERFORM set_config('search_path', v_path, true);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00709: a client could write in storage.objects through a policy 00709 does not know: %', v_bad;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'driver_documents_select') THEN
    RAISE EXCEPTION '00709: driver_documents_select is missing: drivers could not open their own documents';
  END IF;
END
$check$;
