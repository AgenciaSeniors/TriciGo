-- Body that 00873 (PR #2214, the shipments of a business) leaves in notify_ride_status_change, copied from that PR.
-- It goes after pr2216-notify.sql.
DO $pr2214$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.notify_ride_status_change()'::regprocedure),
    $old$  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
$old$, $new$  -- 00873: a parcel of a business that came back, or that TriciGo keeps, was not delivered.
  IF NEW.status = 'completed' AND NEW.corporate_account_id IS NOT NULL THEN
    v_title := COALESCE(public._business_parcel_news(NEW.id) ->> 'title', v_title);
    v_body := COALESCE(public._business_parcel_news(NEW.id) ->> 'body', v_body);
  END IF;

  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN
$new$);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure)
       <> '9a188083e6821a81422415c54a4b5d06' THEN
    RAISE EXCEPTION '00873 body did not reproduce';
  END IF;
END
$pr2214$;
