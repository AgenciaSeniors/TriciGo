\timing on
-- Run as: psql -d rehearsal_00776_postgrest -f diag.sql (after run.sh, optionally after scale.sql).
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
SELECT 'as is', count(*) FROM public.panel_ride_search WHERE passenger_name ILIKE '%Luz%' OR driver_name ILIKE '%Luz%' OR pickup_address ILIKE '%Luz%';
SELECT 'users all', count(*) FROM public.users;
RESET ROLE;
-- Diagnosis only, rolled back: the two users policies that call is_admin() once per row, wrapped.
ALTER POLICY users_select_own ON public.users USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));
ALTER POLICY users_admin_select ON public.users USING ((SELECT public.is_admin()));
SET LOCAL ROLE authenticated;
SELECT 'wrapped', count(*) FROM public.panel_ride_search WHERE passenger_name ILIKE '%Luz%' OR driver_name ILIKE '%Luz%' OR pickup_address ILIKE '%Luz%';
SELECT 'users all wrapped', count(*) FROM public.users;
ROLLBACK;
