-- Body that 00872 (PR #2216, the shipments of a business) leaves in notify_ride_status_change, copied from that PR.
-- It goes after pr2160-notify.sql.
DO $pr2216$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.notify_ride_status_change()'::regprocedure),
    $old$  IF v_recipient_id IS NULL THEN
$old$, $new$  -- 00872: a shipment of a business. Who follows it is told, with the reason, and not about what they did themselves.
  IF v_recipient_id = NEW.customer_id AND NEW.corporate_account_id IS NOT NULL THEN
    v_recipient_id := NULLIF(public._ride_contact(NEW.id, NEW.customer_id), NEW.canceled_by);
    IF NEW.status = 'canceled' THEN  -- only here: a completed ride was read again into NEW, and is no longer a public.rides
      IF public._business_cancel_text(NEW) IS NOT NULL THEN
        v_title := 'Envío cancelado';
        v_body := public._business_cancel_text(NEW);
      END IF;
    END IF;
  END IF;

  IF v_recipient_id IS NULL THEN
$new$);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure)
       <> '934ad92bb7e19e4387441d025ad8dd20' THEN
    RAISE EXCEPTION '00872 body did not reproduce';
  END IF;
END
$pr2216$;
