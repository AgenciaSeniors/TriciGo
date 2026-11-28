-- Seed of the 00709 rehearsal. Written as the superuser, so neither RLS nor the review guard
-- touches it. Timestamps are explicit: the reopen pass compares them.
SET client_min_messages = warning;

-- People: two drivers, an admin who reviewed, and the platform account the reopen logs as.
INSERT INTO public.users (id, role) VALUES
  ('00000000-0000-0000-0000-000000000001', 'admin'),       -- platform account
  ('a0000000-0000-4000-8000-0000000000a1', 'admin'),       -- reviewer
  ('a0000000-0000-4000-8000-0000000000d1', 'driver'),      -- driver A
  ('a0000000-0000-4000-8000-0000000000d2', 'driver');      -- driver B
INSERT INTO public.driver_profiles (id, user_id) VALUES
  ('d0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000d1'),
  ('d0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-0000000000d2');

-- Files. pN are the reviewed cases; q1/q2 are the RLS probes (uploaded by storage-upload, no owner).
INSERT INTO storage.objects (bucket_id, name, created_at, updated_at) VALUES
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/national_id/IMG_1.jpg',      '2026-07-01 10:00+00', '2026-07-10 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/drivers_license/IMG_2.jpg',  '2026-07-01 10:00+00', '2026-07-11 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/vehicle_photo/IMG_3.jpg',    '2026-07-01 10:00+00', '2026-07-03 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000b2/national_id/IMG_4.jpg',      '2026-07-01 10:00+00', '2026-07-10 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000b2/drivers_license/IMG_5.jpg',  '2026-07-01 10:00+00', '2026-07-10 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000b2/vehicle_photo/IMG_6.jpg',    '2026-07-01 10:00:00+00', '2026-07-01 10:00:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000b2/selfie/IMG_7.jpg',           '2026-07-01 10:00+00', '2026-07-20 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000b2/operating_license/IMG_8.jpg', '2026-07-01 10:00+00', '2026-07-10 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/vehicle_registration/IMG_9.jpg', '2026-07-01 10:00+00', '2026-07-10 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/operating_license/IMG_10.jpg', '2026-07-01 10:00+00', '2026-07-15 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/drivers_license/1760000000000-q1.jpg', '2026-10-20 10:00+00', '2026-10-20 10:00+00'),
  ('driver-documents', 'driver-docs/d0000000-0000-4000-8000-0000000000b2/drivers_license/1760000000000-q2.jpg', '2026-10-20 10:00+00', '2026-10-20 10:00+00'),
  ('avatars', 'a0000000-0000-4000-8000-0000000000d1/avatar.jpg', '2026-10-20 10:00+00', '2026-10-20 10:00+00');

INSERT INTO public.driver_documents
  (id, driver_id, document_type, storage_path, uploaded_at, is_verified, verified_by, verified_at, rejection_reason, mime_type)
VALUES
  -- d1: approved 07-02; the re-upload of 07-10 inserted l1 on the same path. Reopened.
  ('dd000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-0000000000a1', 'national_id',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/national_id/IMG_1.jpg', '2026-07-01 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-02 10:00+00', NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000a1', 'd0000000-0000-4000-8000-0000000000a1', 'national_id',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/national_id/IMG_1.jpg', '2026-07-10 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  -- d2: approved 07-02; the object's updated_at moved 07-11 with no new row. Stays approved: Storage
  -- moves updated_at on any UPDATE of the row, so 00709 does not read it.
  ('dd000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-0000000000a1', 'drivers_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/drivers_license/IMG_2.jpg', '2026-07-01 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-02 10:00+00', NULL, 'image/jpeg'),
  -- d3: approved 07-05; the object last changed 07-03, before the review. Stays approved.
  ('dd000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-0000000000a1', 'vehicle_photo',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/vehicle_photo/IMG_3.jpg', '2026-07-01 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-05 10:00+00', NULL, 'image/jpeg'),
  -- d4: never reviewed, with a later row on the same path. Untouched: it is pending already.
  ('dd000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-0000000000b2', 'national_id',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/national_id/IMG_4.jpg', '2026-07-01 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000a4', 'd0000000-0000-4000-8000-0000000000b2', 'national_id',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/national_id/IMG_4.jpg', '2026-07-10 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  -- d5: approved 07-12, after the re-upload of 07-10 (l5). The admin saw the new file. Stays.
  ('dd000000-0000-4000-8000-000000000005', 'd0000000-0000-4000-8000-0000000000b2', 'drivers_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/drivers_license/IMG_5.jpg', '2026-07-01 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-12 10:00+00', NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000a5', 'd0000000-0000-4000-8000-0000000000b2', 'drivers_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/drivers_license/IMG_5.jpg', '2026-07-10 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  -- d6: approved with no verified_at; the object is the first upload, written just before the row. Stays.
  ('dd000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-0000000000b2', 'vehicle_photo',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/vehicle_photo/IMG_6.jpg', '2026-07-01 10:00:30+00',
   true, NULL, NULL, NULL, 'image/jpeg'),
  -- d7: approved with no verified_at; re-uploaded 07-20 (l7). Reopened.
  ('dd000000-0000-4000-8000-000000000007', 'd0000000-0000-4000-8000-0000000000b2', 'selfie',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/selfie/IMG_7.jpg', '2026-07-01 10:00:05+00',
   true, NULL, NULL, NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000a7', 'd0000000-0000-4000-8000-0000000000b2', 'selfie',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/selfie/IMG_7.jpg', '2026-07-20 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  -- d9: approved 07-02; re-uploaded 07-10 (l9), and l9 was approved 07-12: an admin saw the file
  -- the path shows now. Both stay approved.
  ('dd000000-0000-4000-8000-000000000009', 'd0000000-0000-4000-8000-0000000000a1', 'vehicle_registration',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/vehicle_registration/IMG_9.jpg', '2026-07-01 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-02 10:00+00', NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000a9', 'd0000000-0000-4000-8000-0000000000a1', 'vehicle_registration',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/vehicle_registration/IMG_9.jpg', '2026-07-10 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-12 10:00+00', NULL, 'image/jpeg'),
  -- d10: approved 07-02, with notes; re-uploaded 07-10 (l10a, approved 07-11) and again 07-15
  -- (l10b, pending). Nobody saw the file of 07-15: d10 and l10a are reopened.
  ('dd000000-0000-4000-8000-000000000010', 'd0000000-0000-4000-8000-0000000000a1', 'operating_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/operating_license/IMG_10.jpg', '2026-07-01 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-02 10:00+00', NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000b0', 'd0000000-0000-4000-8000-0000000000a1', 'operating_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/operating_license/IMG_10.jpg', '2026-07-10 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-11 10:00+00', NULL, 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000c0', 'd0000000-0000-4000-8000-0000000000a1', 'operating_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/operating_license/IMG_10.jpg', '2026-07-15 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  -- d8: rejected 07-02, later re-uploaded on the same path. Untouched: not approved, keeps its reason.
  ('dd000000-0000-4000-8000-000000000008', 'd0000000-0000-4000-8000-0000000000b2', 'operating_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/operating_license/IMG_8.jpg', '2026-07-01 10:00:05+00',
   false, 'a0000000-0000-4000-8000-0000000000a1', '2026-07-02 10:00+00', 'Foto borrosa', 'image/jpeg'),
  ('dd000000-0000-4000-8000-0000000000a8', 'd0000000-0000-4000-8000-0000000000b2', 'operating_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000b2/operating_license/IMG_8.jpg', '2026-07-10 10:00:05+00',
   false, NULL, NULL, NULL, 'image/jpeg'),
  -- q1: a reviewed document of the unique-name era, for the RLS probes. Stays approved.
  ('dd000000-0000-4000-8000-0000000000f1', 'd0000000-0000-4000-8000-0000000000a1', 'drivers_license',
   'driver-docs/d0000000-0000-4000-8000-0000000000a1/drivers_license/1760000000000-q1.jpg', '2026-10-20 10:00:05+00',
   true, 'a0000000-0000-4000-8000-0000000000a1', '2026-10-21 10:00+00', NULL, 'image/jpeg');

-- d10 carried review notes and a score: the reopen clears them and logs them.
UPDATE public.driver_documents SET verification_notes = 'Coincide con la cédula', face_match_score = 0.91
 WHERE id = 'dd000000-0000-4000-8000-000000000010';
