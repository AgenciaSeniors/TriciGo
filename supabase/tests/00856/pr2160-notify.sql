-- Body that PR #2160 (00855, TG-492) leaves in notify_ride_status_change, copied from that PR.
DO $pr2160$
BEGIN
  EXECUTE replace(pg_get_functiondef('public.notify_ride_status_change()'::regprocedure),
    $old$        v_body := 'Tu viaje fue cancelado';
$old$, $new$        v_body := 'Tu viaje fue cancelado';
        -- 00855: nobody canceled this one: the company stopped paying (TG-492).
        IF NEW.cancellation_reason = 'company_no_longer_pays' THEN
          v_title := CASE WHEN v_is_delivery THEN 'Envío cancelado' ELSE 'Viaje cancelado' END;
          v_body := public._company_stopped_paying_text(NEW);
        END IF;
$new$);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_ride_status_change()'::regprocedure)
       <> '80550451c12466cc2f26f65c1c4e2280' THEN
    RAISE EXCEPTION 'pr2160 body did not reproduce';
  END IF;
END
$pr2160$;
