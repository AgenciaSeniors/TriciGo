-- What 00879 needs of 00875 (TG-447), copied from that migration at 8190aada8: open_business_claim(), which 00879 changes. Its
-- table has the columns it uses, and who may follow a shipment (00872) is a stand-in: everybody, as an admin of the business.
CREATE TABLE public.business_claims (id uuid PRIMARY KEY, ride_id uuid NOT NULL REFERENCES public.rides(id), corporate_account_id uuid, kind text NOT NULL,
  description text NOT NULL, status text NOT NULL DEFAULT 'open', opened_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public._business_access(p_ride_id uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'admin'::text $$;
CREATE FUNCTION public._business_shipment_refused() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$;

CREATE OR REPLACE FUNCTION public.open_business_claim(p_ride_id uuid, p_kind text, p_description text, p_claim_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_access text := public._business_access(p_ride_id);
  v_text   text := btrim(replace(COALESCE(p_description, ''), chr(13), ''));
  v_ride   public.rides;
  v_claim  public.business_claims;
  v_again  boolean;
BEGIN
  IF v_access IS NULL THEN
    PERFORM public._business_shipment_refused();
  ELSIF p_claim_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Falta la clave del reclamo.', DETAIL = 'request_key_required';
  ELSIF p_kind IS NULL OR p_kind NOT IN ('lost', 'damaged', 'not_received', 'charge', 'other') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Elige qué pasó con el envío.', DETAIL = 'claim_kind_invalid';
  ELSIF p_kind = 'charge' AND v_access <> 'admin' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Solo un administrador del negocio puede reclamar un cobro.', DETAIL = 'not_corporate_admin';
  ELSIF char_length(v_text) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Cuenta qué pasó, entre 10 y 2000 letras.', DETAIL = 'claim_description_invalid';
  END IF;

  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
  SELECT * INTO v_claim FROM public.business_claims c WHERE c.id = p_claim_id;
  v_again := v_claim.id IS NOT NULL;
  IF v_again THEN
    IF v_claim.ride_id <> p_ride_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese reclamo ya se envió por otro envío.', DETAIL = 'business_request_changed';
    END IF;
  ELSIF v_ride.pickup_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'El conductor no recogió este paquete: no hay nada que reclamar.', DETAIL = 'claim_before_pickup';
  ELSIF EXISTS (SELECT 1 FROM public.business_claims c WHERE c.ride_id = p_ride_id AND c.status IN ('open', 'reviewing')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Este envío ya tiene un reclamo sin responder.', DETAIL = 'claim_already_open';
  ELSE
    INSERT INTO public.business_claims (id, ride_id, corporate_account_id, kind, description, opened_by)
    VALUES (p_claim_id, p_ride_id, v_ride.corporate_account_id, p_kind, v_text, v_uid)
    RETURNING * INTO v_claim;
    -- Without what the person wrote.
    PERFORM public._support_send('business-claim-alert',
      (SELECT array_agg(u.id) FROM public.users u WHERE u.role IN ('admin', 'super_admin', 'operator') AND u.is_active),
      'Reclamo de un negocio', CASE p_kind WHEN 'lost' THEN 'Paquete perdido' WHEN 'damaged' THEN 'Paquete dañado'
        WHEN 'not_received' THEN 'El destinatario no lo recibió' WHEN 'charge' THEN 'Un cobro' ELSE 'Otro motivo' END
        || ' · Envío ' || left(p_ride_id::text, 8), 'business_claim', NULL);
  END IF;
  RETURN jsonb_build_object('claim_id', v_claim.id, 'status', v_claim.status, 'created_at', v_claim.created_at, 'repeated', v_again);
END;
$function$;
REVOKE ALL ON FUNCTION public.open_business_claim(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_business_claim(uuid, text, text, uuid) TO authenticated;
