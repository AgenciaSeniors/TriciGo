-- Scaffold of the 00782 rehearsal: the world after 00745 (its own rehearsal scaffold, then the real
-- migration, as production holds it), the bicycle of 00779 and the vehicle rules of 00781.
\ir ../00745/scaffold.sql

BEGIN;
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00745_multi_vehicle_drivers.sql
COMMIT;
RESET SESSION AUTHORIZATION;

-- 00779 (its own transaction: a new enum value cannot be used in the one that adds it).
ALTER TYPE public.vehicle_type ADD VALUE IF NOT EXISTS 'bicicleta';

-- 00781's columns this rehearsal needs.
ALTER TABLE public.vehicles ADD COLUMN IF NOT EXISTS photo_required_since timestamptz;
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS cargo_only boolean NOT NULL DEFAULT false;

SET ROLE postgres;
\ir vehicle-rules-00781.sql
RESET ROLE;

-- The bodies 00782 patches, as production holds them (2026-12-18).
DO $md5$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.tg_vehicles_client_guard()'::regprocedure)
       IS DISTINCT FROM '8663d6be568d64fd69976c22486ea657'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.ops_review_vehicle(uuid,text,text,text)'::regprocedure)
       IS DISTINCT FROM '3a8e4edafe53add5ed4846004ce1716b' THEN
    RAISE EXCEPTION 'scaffold: 00745 did not leave the production bodies';
  END IF;
END
$md5$;
