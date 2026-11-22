-- supabase/tests/00692/scaffold-extra.sql
-- Additions to the 00659 rehearsal base for 00692: the rides columns that
-- get_shared_trip_state reads (types as in prod on 2026-11-22).
SET ROLE tricigo_owner;
ALTER TABLE public.rides
  ADD COLUMN arrived_at_destination_at timestamptz,
  ADD COLUMN completed_at timestamptz,
  ADD COLUMN canceled_at timestamptz,
  ADD COLUMN share_token text,
  ADD COLUMN share_token_expires_at timestamptz;
