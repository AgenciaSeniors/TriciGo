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
-- supabase/functions/_shared/driver-docs.ts). One more way to rewrite was left, and this
-- migration closes it:
--
-- 1. The Storage policy driver_documents_update (00118, redone in 00210) lets a driver UPDATE the
--    objects in their own folder. Since October the Storage service accepts the drivers' ES256
--    sessions, so an upsert straight against the Storage API rewrites a reviewed file without
--    going through the Edge Function. No client writes this bucket directly: every upload goes
--    through storage-upload with the service role (measured 2026-10-07). The policy is dropped.
--    driver_documents_insert stays: a direct INSERT cannot overwrite an existing object. Without
--    an UPDATE policy, an upsert onto an existing name fails, and so do move and copy onto it.
--
-- 2. Every approved document whose file changed after its review goes back to pending, so an
--    admin looks at it again. Either signal counts:
--      - another row with the same storage_path was uploaded after the review (the app inserted a
--        new row for the re-upload that rewrote the file; the query in CLAUDE.md);
--      - the Storage object was updated after the review (storage.objects.updated_at, which
--        Storage moves on every overwrite).
--    Pending means is_verified false and no review or rejection, as a new upload. Each document
--    leaves one admin_actions row (reopen_document, as the platform account) with the review it
--    had. The driver's status does not change: no dispatch gate reads driver_documents. Once an
--    admin reviews the document again its verified_at is after both signals, so re-running this
--    reopens nothing.
--
-- Rehearsal: supabase/tests/00709/run.sh.

-- 2. Reopen first: it does not lock storage.objects. The DROP POLICY below takes an exclusive lock
--    on it, held until the commit, so it goes last.
WITH changed AS (
  SELECT v.id, v.driver_id, v.document_type, v.storage_path, v.verified_by, v.verified_at
  FROM public.driver_documents v
  WHERE v.is_verified
    AND (
      EXISTS (
        SELECT 1 FROM public.driver_documents l
        WHERE l.storage_path = v.storage_path
          AND l.id <> v.id
          AND l.uploaded_at > coalesce(v.verified_at, v.uploaded_at)
      )
      OR EXISTS (
        -- With no verified_at (rows older than the review timestamps), the first upload itself
        -- lands just before the row, so only a write a minute later counts.
        SELECT 1 FROM storage.objects o
        WHERE o.bucket_id = 'driver-documents'
          AND o.name = v.storage_path
          AND o.updated_at > coalesce(v.verified_at, v.uploaded_at + interval '1 minute')
      )
    )
),
reopened AS (
  UPDATE public.driver_documents d
     SET is_verified = false,
         verified_by = NULL,
         verified_at = NULL,
         rejection_reason = NULL
    FROM changed c
   WHERE d.id = c.id
  RETURNING d.id, c.driver_id, c.document_type, c.storage_path, c.verified_by, c.verified_at
)
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
SELECT '00000000-0000-0000-0000-000000000001'::uuid,
       'reopen_document',
       'driver_document',
       r.id::text,
       jsonb_build_object('is_verified', true, 'verified_by', r.verified_by, 'verified_at', r.verified_at),
       jsonb_build_object('is_verified', false, 'driver_id', r.driver_id,
                          'document_type', r.document_type, 'storage_path', r.storage_path),
       '00709 (TG-25): el archivo cambió después de la revisión'
  FROM reopened r;

-- 1. No UPDATE on the bucket for clients. A short lock wait: if an upload holds storage.objects,
--    the migration fails and is run again, instead of queueing every Storage read behind it.
SET lock_timeout = '5s';
DROP POLICY IF EXISTS driver_documents_update ON storage.objects;
RESET lock_timeout;

-- Checks ------------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_bad text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies
             WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'driver_documents_update') THEN
    RAISE EXCEPTION '00709: storage.objects still has driver_documents_update';
  END IF;

  -- No permissive policy lets a client UPDATE or DELETE in the bucket: neither one that names it,
  -- nor one that names no bucket at all and so reaches every bucket.
  SELECT string_agg(p.policyname || ' (' || p.cmd || ')', ', ' ORDER BY p.policyname)
    INTO v_bad
    FROM pg_policies p
   WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
     AND p.permissive = 'PERMISSIVE'
     AND p.cmd IN ('UPDATE', 'DELETE', 'ALL')
     AND p.roles && ARRAY['anon', 'authenticated', 'public']::name[]
     AND (
       coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') LIKE '%driver-documents%'
       OR coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') NOT LIKE '%bucket_id%'
     );
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00709: a client can still rewrite or delete files in driver-documents through %', v_bad;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'driver_documents_select') THEN
    RAISE EXCEPTION '00709: driver_documents_select is missing: drivers could not open their own documents';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.driver_documents v
    WHERE v.is_verified
      AND (
        EXISTS (SELECT 1 FROM public.driver_documents l
                WHERE l.storage_path = v.storage_path AND l.id <> v.id
                  AND l.uploaded_at > coalesce(v.verified_at, v.uploaded_at))
        OR EXISTS (SELECT 1 FROM storage.objects o
                   WHERE o.bucket_id = 'driver-documents' AND o.name = v.storage_path
                     AND o.updated_at > coalesce(v.verified_at, v.uploaded_at + interval '1 minute'))
      )
  ) THEN
    RAISE EXCEPTION '00709: an approved document whose file changed after its review is still approved';
  END IF;
END
$check$;
