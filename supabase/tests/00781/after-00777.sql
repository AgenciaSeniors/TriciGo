-- Composite case of the rehearsal of 00781 (TG-143 B1): panel_driver_profiles as production has it
-- after 00777, with the 32 columns of the live view and u.is_test as the LAST one. Runs after
-- scaffold.sql, as its owner. 00781 must append cargo_only after is_test, not in the middle (42P16).
SET client_min_messages = warning;
SET ROLE postgres;

-- The driver_profiles columns the live view reads and the scaffold does not have.
ALTER TABLE public.driver_profiles
  ADD COLUMN IF NOT EXISTS total_rides integer DEFAULT 0, ADD COLUMN IF NOT EXISTS zone_id uuid,
  ADD COLUMN IF NOT EXISTS municipality text, ADD COLUMN IF NOT EXISTS province text,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz, ADD COLUMN IF NOT EXISTS suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS suspended_reason text, ADD COLUMN IF NOT EXISTS auto_accept_enabled boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_offline_at timestamptz, ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;

DROP VIEW public.panel_driver_profiles;
CREATE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS
SELECT dp.id, dp.user_id, dp.is_online, dp.total_rides_completed, dp.total_rides, dp.status, dp.rating_avg,
       dp.acceptance_rate, dp.total_rides_offered, dp.city_id, dp.zone_id, dp.municipality, dp.province,
       dp.created_at, dp.approved_at, dp.suspended_at, dp.suspended_reason, dp.is_on_break,
       dp.auto_accept_enabled, dp.last_heartbeat_at, dp.auto_offline_at, dp.terms_accepted_at,
       u.full_name, u.phone, u.email, v.type AS vehicle_type, v.plate_number, v.make AS vehicle_make,
       v.model AS vehicle_model, v.color AS vehicle_color, v.year AS vehicle_year,
       u.is_test
FROM public.driver_profiles dp
JOIN public.users u ON u.id = dp.user_id
LEFT JOIN LATERAL (
  SELECT vh.type, vh.plate_number, vh.make, vh.model, vh.color, vh.year FROM public.vehicles vh
  WHERE vh.driver_id = dp.id AND vh.is_active ORDER BY vh.created_at DESC, vh.id DESC LIMIT 1) v ON true
WHERE (SELECT public.is_admin()) OR (SELECT public.is_marketing()) OR (SELECT public.is_operator());
REVOKE ALL ON public.panel_driver_profiles FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.panel_driver_profiles TO authenticated;
GRANT SELECT ON public.panel_driver_profiles TO service_role;

RESET ROLE;
-- What the checks compare against: the columns and grants before 00781.
CREATE TABLE rehearsal.before_view AS
SELECT (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
         WHERE attrelid = 'public.panel_driver_profiles'::regclass AND attnum > 0 AND NOT attisdropped) AS cols,
       (SELECT relacl::text FROM pg_class WHERE oid = 'public.panel_driver_profiles'::regclass) AS acl;
GRANT SELECT ON rehearsal.before_view TO PUBLIC;
