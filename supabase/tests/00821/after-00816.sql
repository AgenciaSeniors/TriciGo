-- The assignment as 00816 leaves it (a ride already requested keeps its service when that is turned
-- off): the same replacement and md5 as that migration. Run after scaffold.sql.
SET ROLE postgres;
DO $patch$
DECLARE
  v_fn regprocedure := 'public.admin_assign_ride_to_driver(uuid,uuid,text)';
BEGIN
  EXECUTE replace(pg_get_functiondef(v_fn),
    '  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type AND is_active) THEN',
    '  IF NOT EXISTS (SELECT 1 FROM public.service_type_configs WHERE slug = v_ride.service_type) THEN  -- 00816: off or not');
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn) <> '76058720386155402c9f2786ad449202' THEN
    RAISE EXCEPTION 'after-00816: not the body 00816 leaves';
  END IF;
END
$patch$;
RESET ROLE;
