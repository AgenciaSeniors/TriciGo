-- What 00753 (TG-65) leaves on _reclaim_released_ride when it runs before this migration: its
-- exclusions table and its block before the accept_ride_v2 columns (md5 d831dbdf...). run.sh loads
-- it on a second database to rehearse 00745 in that order (edited on 2026-12-18, TG-65 on TG-6).
SET ROLE postgres;
CREATE TABLE IF NOT EXISTS public.ride_driver_exclusions(
  ride_id uuid NOT NULL REFERENCES public.rides(id) ON DELETE CASCADE,
  driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(ride_id,driver_profile_id)
);
DO $sim$
DECLARE v_def text := pg_get_functiondef('public._reclaim_released_ride(uuid)'::regprocedure);
BEGIN
  EXECUTE replace(v_def,
$old$  -- The columns accept_ride_v2 writes, with the values he had when he lost it.$old$,
$new$  -- 00753: re-read only AFTER acquiring the ride lock, also for a previously selected release.
  IF EXISTS (SELECT 1 FROM public.ride_driver_exclusions x
              WHERE x.ride_id=v_ride.id AND x.driver_profile_id=p_driver_id) THEN
    RETURN NULL;
  END IF;

  -- The columns accept_ride_v2 writes, with the values he had when he lost it.$new$);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._reclaim_released_ride(uuid)'::regprocedure)
     IS DISTINCT FROM 'd831dbdfdd1b190baa9c2fc8a260f963' THEN
    RAISE EXCEPTION 'after-00753: the reclaim body is not the one 00753 leaves';
  END IF;
END
$sim$;
RESET ROLE;
