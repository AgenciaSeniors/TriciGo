-- What 00873 needs of 00872 (TG-446), copied from that migration: who works in a business and who answers for a shipment, and
-- the three functions both change. _business_cancel_text is a stand-in: nothing is canceled here.
SET ROLE tricigo_owner;
ALTER TABLE public.business_holds ADD COLUMN followed_by uuid REFERENCES public.users(id);
CREATE OR REPLACE FUNCTION public._business_staff(p_account_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN e.role = 'admin' THEN 'admin' WHEN e.can_book THEN 'booker' ELSE 'member' END
  FROM public.corporate_employees e
  JOIN public.users u ON u.id = e.user_id AND u.is_active
  WHERE e.corporate_account_id = p_account_id AND e.user_id = p_user_id AND e.is_active
    -- The rows of a deleted account end up there, and still active (00657).
    AND e.user_id <> '00000000-0000-0000-0000-000000000099';
$function$;
REVOKE ALL ON FUNCTION public._business_staff(uuid, uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._ride_contact(p_ride_id uuid, p_customer_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.business_holds h WHERE h.ride_id = p_ride_id) THEN p_customer_id ELSE (
    SELECT e.user_id
    FROM public.business_holds h
    JOIN public.corporate_accounts ca ON ca.id = h.corporate_account_id
    JOIN public.corporate_employees e ON e.corporate_account_id = h.corporate_account_id
    CROSS JOIN LATERAL (SELECT public._business_staff(h.corporate_account_id, e.user_id) AS works_as) s
    WHERE h.ride_id = p_ride_id
      AND (s.works_as = 'admin' OR (s.works_as IS NOT NULL AND e.user_id = p_customer_id)
           OR (s.works_as = 'booker' AND e.user_id = h.followed_by))
    ORDER BY e.user_id IS NOT DISTINCT FROM p_customer_id DESC, e.user_id IS NOT DISTINCT FROM h.followed_by DESC,
             e.user_id = ca.created_by DESC, e.user_id
    LIMIT 1) END;
$function$;
REVOKE ALL ON FUNCTION public._ride_contact(uuid, uuid) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public._business_access(p_ride_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN public._business_staff(h.corporate_account_id, auth.uid()) = 'admin' THEN 'admin'
              WHEN public._ride_contact(r.id, r.customer_id) = auth.uid() THEN 'staff' END
  FROM public.business_holds h JOIN public.rides r ON r.id = h.ride_id
  WHERE h.ride_id = p_ride_id;
$function$;
REVOKE ALL ON FUNCTION public._business_access(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public._business_cancel_text(p_ride public.rides) RETURNS text LANGUAGE sql STABLE AS $$ SELECT NULL::text $$;
DO $patch$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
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
      RAISE EXCEPTION '% is not the body 00872 leaves', r.fn;
    END IF;
  END LOOP;
END
$patch$;
RESET ROLE;
