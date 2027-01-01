-- The functions that 00868 (TG-90) and 00872 (TG-446) change and 00873 changes too, as those migrations leave them: 00873
-- has to find its place in both. The helpers answer what they answer for a ride for now and for somebody who still works
-- in the business.
SET ROLE tricigo_owner;
CREATE FUNCTION public._ride_contact(p_ride_id uuid, p_customer_id uuid) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT p_customer_id $$;
CREATE FUNCTION public._business_cancel_text(p_ride public.rides) RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
CREATE FUNCTION public._scheduled_price_cancel_free(p_ride public.rides) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
DO $patch$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.cancel_ride(uuid,text)', NULL,
     $x$  v_canceled_by := v_caller_uid;$x$,
     $x$  -- 00868: the right belongs to this ride and rider, independent of the supplied reason.
  IF v_is_customer AND public._scheduled_price_cancel_free(v_ride)
     AND NULLIF(btrim(p_reason),'') IS NULL THEN
    p_reason := 'scheduled_price_rose';
  END IF;
  v_canceled_by := v_caller_uid;$x$),
    ('public.cancel_ride(uuid,text)', '6ae1d33742d68692beb1b41468181be6',
     $x$  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt;$x$,
     $x$  v_eligible := v_active AND NOT v_within_grace AND NOT v_reason_exempt
    AND NOT (v_is_customer AND public._scheduled_price_cancel_free(v_ride));  -- 00868$x$),
    ('public.notify_ride_status_change()', '934ad92bb7e19e4387441d025ad8dd20',
     $x$  IF v_recipient_id IS NULL THEN
$x$,
     $x$  -- 00872: a shipment of a business. Who follows it is told, with the reason, and not about what they did themselves.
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
$x$),
    ('public.notify_ride_status_sms()', '0a88fd2294cb1efe8619d270a91fbd4f',
     $x$  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
$x$,
     $x$  -- 00872: a shipment of a business: who follows it, and the reason. Two parts at most, as the texts of 00819.
  IF v_recipient_id = NEW.customer_id AND NEW.corporate_account_id IS NOT NULL THEN
    v_recipient_id := NULLIF(public._ride_contact(NEW.id, NEW.customer_id), NEW.canceled_by);
    v_body := COALESCE('TriciGo: ' || public._business_cancel_text(NEW), v_body);
  END IF;
  IF v_recipient_id IS NULL THEN RETURN NEW; END IF;
$x$),
    ('public.send_delivery_receipt_email()', '16bfdfdb0154b23b2dcff74e3cae7317',
     $x$WHERE u.id = NEW.customer_id LIMIT 1;
$x$,
     $x$WHERE u.id = public._ride_contact(NEW.id, NEW.customer_id) LIMIT 1;  -- 00872
$x$)
  ) AS t(fn, after_md5, old_text, new_text)
  LOOP
    EXECUTE replace(pg_get_functiondef(r.fn::regprocedure), r.old_text, r.new_text);
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn::regprocedure) <> r.after_md5 THEN
      RAISE EXCEPTION '% is not the body 00868 or 00872 leaves', r.fn;
    END IF;
  END LOOP;
END
$patch$;
