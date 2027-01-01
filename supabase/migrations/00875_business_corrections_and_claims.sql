-- ============================================================
-- 00875 (TG-447, slice S14 of TG-5) — correcting what a business was charged, its disputes and its claims
--
-- WHY
--   A delivered shipment is charged once (00849) and what a wait or a return cost over its reserve stays pending (00873).
--   Nothing gives any of it back. process_dispute_refund pays the personal wallet of the employee who asked for the
--   shipment, with the money of the shop (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P2-1). A shop has no way
--   to say that a parcel was lost: a ticket belongs to one person, and an admin cannot open one about a shipment somebody
--   else asked for. And the panel counts as earned a commission that nobody has paid.
--
-- WHAT
--   1. business_corrections: a charge of a shipment that was too high, by how much, why and who said so. Only down, and never
--      below zero: what was taken stays written as it was, and the correction points at that entry of the ledger.
--      What the business had not paid is forgiven first (business_extras.forgiven_cup); the rest goes back to its balance
--      from the commissions of TriciGo. The driver keeps what they were paid. The same key twice is one correction.
--   2. admin_correct_business_charge(), for the admins of TriciGo, never about a business or a shipment of their own.
--   3. process_dispute_refund() goes through the same door when the ride is a shipment of the pilot: the money goes to the
--      business. Any other ride is refunded as today.
--   4. business_claims: lost, damaged, not received, a wrong charge. It hangs from the shipment, so it is the business's and
--      not of whoever wrote it. The team answers it by hand. An answer moves no money: for that there is a correction.
--   5. get_platform_earnings, get_admin_dashboard_metrics and _team_digest_totals stop counting what a business has not paid, or
--      was forgiven, until it pays it.
--   The yes to an extra is pay_business_pending() (00873): nothing charges one by itself.
--
--   Lock order: the dispute, the ride, its hold, the business's row of the pilot, its account and the one of the commissions by
--   ascending id, its extras (00847, 00849, 00873).
--
-- The screens of the shop and of the panel are other slices. Nobody is in the pilot: applying this changes no ride of today.
-- Needs 00872 and 00873. Rehearsal: supabase/tests/00875/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

DO $needs$
BEGIN
  IF to_regprocedure('public._business_access(uuid)') IS NULL OR to_regprocedure('public._business_block(uuid,integer)') IS NULL THEN
    RAISE EXCEPTION '00875: apply 00872 and 00873 first';
  END IF;
END
$needs$;

-- 1. Tables. -------------------------------------------------------------------------------------
-- Forgiven counts as paid too, so everything that reads what is left to pay (00873) goes on as it is.
ALTER TABLE public.business_extras ADD COLUMN IF NOT EXISTS forgiven_cup integer NOT NULL DEFAULT 0;
ALTER TABLE public.business_extras DROP CONSTRAINT IF EXISTS business_extras_forgiven;
ALTER TABLE public.business_extras ADD CONSTRAINT business_extras_forgiven CHECK (forgiven_cup BETWEEN 0 AND paid_cup);
COMMENT ON COLUMN public.business_extras.forgiven_cup IS
  '00875: how much of paid_cup TriciGo forgave. The business really paid paid_cup - forgiven_cup.';

CREATE TABLE IF NOT EXISTS public.business_claims (
  id                   uuid PRIMARY KEY,
  ride_id              uuid NOT NULL REFERENCES public.rides(id),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id),
  kind                 text NOT NULL CHECK (kind IN ('lost', 'damaged', 'not_received', 'charge', 'other')),
  description          text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000),
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved', 'rejected')),
  opened_by            uuid NOT NULL REFERENCES public.users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  handled_by           uuid,
  answer               text,
  closed_at            timestamptz,
  CHECK ((status IN ('resolved', 'rejected')) = (closed_at IS NOT NULL)),
  CHECK (closed_at IS NULL OR answer IS NOT NULL)
);
COMMENT ON TABLE public.business_claims IS
  '00875: what a business claims about one of its shipments. The id is the one the screen made, so sending it twice is one claim. Kept with the shipment, as its disputes: it is a case, one at a time, and not a trail of events. Written only by open_business_claim() and ops_answer_business_claim().';
-- One at a time per shipment. A closed one leaves room for another.
CREATE UNIQUE INDEX IF NOT EXISTS business_claims_live_key ON public.business_claims (ride_id) WHERE status IN ('open', 'reviewing');
CREATE INDEX IF NOT EXISTS business_claims_account_idx ON public.business_claims (corporate_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS business_claims_ride_idx ON public.business_claims (ride_id);

-- No key to users on corrected_by: this trail stays when somebody deletes the account.
CREATE TABLE IF NOT EXISTS public.business_corrections (
  request_key             uuid PRIMARY KEY,
  ride_id                 uuid NOT NULL REFERENCES public.rides(id),
  corporate_account_id    uuid NOT NULL REFERENCES public.corporate_accounts(id),
  amount_cup              integer NOT NULL CHECK (amount_cup > 0),
  forgiven_cup            integer NOT NULL CHECK (forgiven_cup >= 0),
  refunded_cup            integer NOT NULL CHECK (refunded_cup >= 0),
  cost_before_cup         integer NOT NULL,
  reason                  text NOT NULL,
  claim_id                uuid REFERENCES public.business_claims(id),
  dispute_id              uuid UNIQUE REFERENCES public.ride_disputes(id),
  corrects_transaction_id uuid NOT NULL REFERENCES public.ledger_transactions(id),
  ledger_transaction_id   uuid UNIQUE REFERENCES public.ledger_transactions(id),
  corrected_by            uuid NOT NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  CHECK (forgiven_cup + refunded_cup = amount_cup),
  CHECK (amount_cup <= cost_before_cup),
  CHECK ((refunded_cup > 0) = (ledger_transaction_id IS NOT NULL))
);
COMMENT ON TABLE public.business_corrections IS
  '00875: how much less a shipment cost a business, and why. corrects_transaction_id is the charge, which stays as it was. ledger_transaction_id is NULL when all of it was still unpaid. Kept as long as the ledger it explains. Written only by _business_correct().';
CREATE INDEX IF NOT EXISTS business_corrections_ride_idx ON public.business_corrections (ride_id);

ALTER TABLE public.business_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_claims FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.business_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_claims TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_corrections TO service_role;

-- 2. Small things the rest uses. -----------------------------------------------------------------
-- What a shipment costs the business today: what was taken, what it still owes and what it paid of that, less the corrections.
-- NULL: it has not been charged.
CREATE OR REPLACE FUNCTION public._business_cost(p_ride_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT (h.captured_cup
          + COALESCE((SELECT x.amount_cup FROM public.business_extras x WHERE x.ride_id = h.ride_id), 0)
          - COALESCE((SELECT sum(c.amount_cup) FROM public.business_corrections c WHERE c.ride_id = h.ride_id), 0))::integer
  FROM public.business_holds h WHERE h.ride_id = p_ride_id AND h.status = 'captured';
$function$;

-- Somebody who wins or loses with this shipment: they asked for it, they drove it, or the business is theirs.
CREATE OR REPLACE FUNCTION public._business_own_ride(p_ride public.rides)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT public._ops_is_ride_party(p_ride.id)
      OR EXISTS (SELECT 1 FROM public.corporate_accounts a WHERE a.id = p_ride.corporate_account_id AND a.created_by = auth.uid())
      OR EXISTS (SELECT 1 FROM public.corporate_employees e
                  WHERE e.corporate_account_id = p_ride.corporate_account_id AND e.user_id = auth.uid() AND e.is_active);
$function$;

-- The admins of the business and, if given, one more person while they work there. No figures: an employee does not read them.
CREATE OR REPLACE FUNCTION public._business_tell(p_rpc text, p_account_id uuid, p_ride_id uuid, p_also uuid, p_title text, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM public._ops_notice_push(p_rpc, p_ride_id,
    (SELECT array_agg(t.user_id) FROM (
       SELECT e.user_id FROM public.corporate_employees e
        WHERE e.corporate_account_id = p_account_id AND e.is_active
          AND CASE WHEN e.user_id = p_also THEN public._business_staff(p_account_id, e.user_id) IS NOT NULL
                   ELSE public._business_staff(p_account_id, e.user_id) = 'admin' END
        ORDER BY (e.user_id = p_also) DESC, e.user_id LIMIT 20) t),  -- p_also is never the one left out
    p_title, p_body, '{"event": "business_case"}'::jsonb);
END;
$function$;

-- 3. The correction. ---------------------------------------------------------------------------------
-- p_expected_cost_cup is what the screen showed; a dispute has its own amount and says NULL.
CREATE OR REPLACE FUNCTION public._business_correct(
  p_ride_id uuid, p_amount_cup integer, p_expected_cost_cup integer, p_reason text, p_request_key uuid,
  p_claim_id uuid DEFAULT NULL, p_dispute_id uuid DEFAULT NULL)
 RETURNS public.business_corrections
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_ride      public.rides;
  v_hold      public.business_holds;
  v_done      public.business_corrections;
  v_cost      integer;
  v_charge    uuid;
  v_available uuid;
  v_revenue   uuid;
  v_unpaid    integer;
  v_forgiven  integer;
  v_refunded  integer;
  v_tx        uuid;
BEGIN
  -- Only who corrects gets here with a session: the two doors check the role.
  IF v_uid IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de TriciGo puede corregir lo que se le cobró a un negocio.', DETAIL = 'not_admin';
  END IF;
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
  SELECT * INTO v_hold FROM public.business_holds h WHERE h.ride_id = p_ride_id FOR UPDATE;
  IF v_hold.ride_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese envío no es de un negocio.', DETAIL = 'business_shipment_not_found';
  ELSIF public._business_own_ride(v_ride) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No puedes corregir el cobro de un envío o de un negocio en el que participas.', DETAIL = 'self_action';
  END IF;

  -- Who has the ride has every correction of it.
  SELECT * INTO v_done FROM public.business_corrections c WHERE c.request_key = p_request_key;
  IF v_done.request_key IS NOT NULL THEN
    IF v_done.ride_id <> p_ride_id OR v_done.amount_cup <> p_amount_cup THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esa corrección ya se hizo con otros datos.', DETAIL = 'business_request_changed';
    END IF;
    RETURN v_done;
  END IF;

  IF v_hold.status <> 'captured' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este envío no se ha cobrado, así que no hay nada que corregir. Si acaba de terminar, espera unos minutos.', DETAIL = 'business_not_charged';
  END IF;
  -- Outside the pilot its account is closed: the money would stay where nobody can use it.
  PERFORM 1 FROM public.business_pilot_accounts b WHERE b.corporate_account_id = v_hold.corporate_account_id AND b.enrolled FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Esta empresa no está en el piloto de negocios.', DETAIL = 'business_not_in_pilot';
  END IF;
  SELECT t.id INTO v_charge FROM public.ledger_transactions t WHERE t.idempotency_key = 'corporate_ride_payment:' || p_ride_id;

  -- A payment of what is pending, another shipment that ends and a booking line up here.
  v_available := public._business_wallet(v_hold.corporate_account_id, 'corporate_cash');
  v_revenue   := public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue');
  BEGIN
    PERFORM 1 FROM public.wallet_accounts w WHERE w.id IN (v_available, v_revenue) ORDER BY w.id FOR UPDATE;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Hay otro movimiento de este negocio en curso. Inténtalo de nuevo.', DETAIL = 'business_busy';
  END;

  v_cost := public._business_cost(p_ride_id);
  IF p_expected_cost_cup IS NOT NULL AND p_expected_cost_cup <> v_cost THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Lo que cuesta este envío cambió: ahora son %s CUP. Revisa el monto.', to_char(v_cost, 'FM999,999,990')),
      DETAIL = 'business_cost_changed', HINT = v_cost::text;
  ELSIF p_amount_cup > v_cost THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = format('Este envío le costó %s CUP al negocio: no se puede corregir por más.', to_char(v_cost, 'FM999,999,990')),
      DETAIL = 'correction_over_cost', HINT = v_cost::text;
  END IF;

  SELECT x.amount_cup - x.paid_cup INTO v_unpaid FROM public.business_extras x WHERE x.ride_id = p_ride_id FOR UPDATE;
  v_forgiven := LEAST(p_amount_cup, COALESCE(v_unpaid, 0));
  v_refunded := p_amount_cup - v_forgiven;

  IF v_forgiven > 0 THEN
    -- Orders open when nothing is owed (TG-5, 15444): a part that is forgiven does not open them, and all of it does:
    -- what is forgiven counts in paid_cup, and a mark on a paid debt is worth nothing.
    PERFORM public._business_block(v_hold.corporate_account_id);  -- what it reached, before this takes a part away
    UPDATE public.business_extras SET paid_cup = paid_cup + v_forgiven, forgiven_cup = forgiven_cup + v_forgiven WHERE ride_id = p_ride_id;
  END IF;

  IF v_refunded > 0 THEN
    -- The balance follows the dollar: without a rate of today these CUP would have the wrong dollars behind.
    IF COALESCE(public.get_fresh_exchange_rate(), 0) <= 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'No hay una tasa del dólar de hoy. Espera a que se actualice y vuelve a intentarlo.', DETAIL = 'fx_unavailable';
    END IF;
    -- No author (00847): a person can read the ledger rows they made, and this is the money of the business.
    INSERT INTO public.ledger_transactions (idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
    VALUES ('business_correction:' || p_request_key, 'adjustment', 'posted', 'business_correction', p_ride_id,
            'Corrección del cobro del envío #' || left(p_ride_id::text, 8), jsonb_build_object('corrects', v_charge), NULL)
    RETURNING id INTO v_tx;
    WITH moved AS (
      UPDATE public.wallet_accounts w SET balance = w.balance + m.amount, updated_at = now()
      FROM (VALUES (v_available, v_refunded), (v_revenue, -v_refunded)) m(id, amount)
      WHERE w.id = m.id RETURNING w.id, m.amount, w.balance)
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
    SELECT v_tx, moved.id, moved.amount, moved.balance FROM moved;
  END IF;

  INSERT INTO public.business_corrections (request_key, ride_id, corporate_account_id, amount_cup, forgiven_cup, refunded_cup, cost_before_cup,
    reason, claim_id, dispute_id, corrects_transaction_id, ledger_transaction_id, corrected_by)
  VALUES (p_request_key, p_ride_id, v_hold.corporate_account_id, p_amount_cup, v_forgiven, v_refunded, v_cost,
    p_reason, p_claim_id, p_dispute_id, v_charge, v_tx, v_uid)
  RETURNING * INTO v_done;

  PERFORM public._business_tell('business_correction', v_hold.corporate_account_id, p_ride_id, NULL,
    'Corregimos el cobro de un envío', 'Mira los movimientos de tu negocio.');
  RETURN v_done;
END;
$function$;

-- What an admin of TriciGo calls. p_request_key is a uuid the screen keeps, with its amount, until it has an answer.
CREATE OR REPLACE FUNCTION public.admin_correct_business_charge(
  p_ride_id uuid, p_amount_cup integer, p_expected_cost_cup integer, p_reason text, p_request_key uuid, p_claim_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_done   public.business_corrections;
  v_before boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de TriciGo puede corregir lo que se le cobró a un negocio.', DETAIL = 'not_admin';
  ELSIF p_request_key IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Falta la clave de la corrección.', DETAIL = 'request_key_required';
  ELSIF p_amount_cup IS NULL OR p_amount_cup <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe un monto en CUP mayor que cero.', DETAIL = 'invalid_amount';
  ELSIF p_expected_cost_cup IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Falta lo que costaba el envío en la pantalla.', DETAIL = 'business_cost_changed';
  ELSIF length(v_reason) NOT BETWEEN 5 AND 1000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe el motivo, entre 5 y 1000 letras.', DETAIL = 'reason_required';
  ELSIF p_claim_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.business_claims c WHERE c.id = p_claim_id AND c.ride_id = p_ride_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese reclamo no es de este envío.', DETAIL = 'claim_not_found';
  END IF;

  PERFORM 1 FROM public.rides r WHERE r.id = p_ride_id FOR UPDATE;
  v_before := EXISTS (SELECT 1 FROM public.business_corrections c WHERE c.request_key = p_request_key);
  v_done := public._business_correct(p_ride_id, p_amount_cup, p_expected_cost_cup, v_reason, p_request_key, p_claim_id, NULL);
  IF NOT v_before THEN
    INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
    VALUES (auth.uid(), 'business_correction', 'ride', p_ride_id::text, v_reason, jsonb_build_object('cost_cup', v_done.cost_before_cup),
            jsonb_build_object('cost_cup', v_done.cost_before_cup - v_done.amount_cup, 'forgiven_cup', v_done.forgiven_cup,
                               'refunded_cup', v_done.refunded_cup, 'request_key', p_request_key, 'claim_id', p_claim_id));
  END IF;
  RETURN jsonb_build_object('amount_cup', v_done.amount_cup, 'forgiven_cup', v_done.forgiven_cup, 'refunded_cup', v_done.refunded_cup,
    'cost_cup', public._business_cost(p_ride_id), 'repeated', v_before);
END;
$function$;

-- The money of one shipment, for the admins of the business and the team: the same figures in the web and in the panel.
CREATE OR REPLACE FUNCTION public.get_business_charge(p_ride_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_team boolean := auth.uid() IS NOT NULL AND public.is_ops_staff();
BEGIN
  IF NOT v_team AND public._business_access(p_ride_id) IS DISTINCT FROM 'admin' THEN
    PERFORM public._business_shipment_refused();
  END IF;
  RETURN (SELECT jsonb_build_object(
      'ride_id', h.ride_id, 'business_id', h.corporate_account_id, 'reserved_cup', h.amount_cup, 'charged', h.status = 'captured',
      'charged_cup', h.captured_cup, 'extra_cup', COALESCE(x.amount_cup, 0), 'extra_paid_cup', COALESCE(x.paid_cup - x.forgiven_cup, 0),
      'extra_forgiven_cup', COALESCE(x.forgiven_cup, 0), 'extra_owed_cup', COALESCE(x.amount_cup - x.paid_cup, 0),
      'cost_cup', public._business_cost(h.ride_id),
      'corrections', (SELECT COALESCE(jsonb_agg(jsonb_build_object('amount_cup', c.amount_cup, 'forgiven_cup', c.forgiven_cup,
                          'refunded_cup', c.refunded_cup, 'created_at', c.created_at, 'claim_id', c.claim_id, 'from_dispute', c.dispute_id IS NOT NULL,
                          -- Why, and who, is for the team.
                          'reason', CASE WHEN v_team THEN c.reason END, 'corrected_by', CASE WHEN v_team THEN c.corrected_by END)
                          ORDER BY c.created_at, c.request_key), '[]'::jsonb)
                      FROM public.business_corrections c WHERE c.ride_id = h.ride_id))
    FROM public.business_holds h LEFT JOIN public.business_extras x ON x.ride_id = h.ride_id WHERE h.ride_id = p_ride_id);
END;
$function$;

-- 4. The claims. ---------------------------------------------------------------------------------------
-- p_claim_id is a uuid the screen made. Whoever can follow the shipment (00872) can claim; what was charged, only an admin.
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

-- The claims of a business: all of them for an admin, and for anybody else the ones of the shipments they follow.
CREATE OR REPLACE FUNCTION public.get_business_claims(p_account_id uuid, p_ride_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public._business_staff(p_account_id, auth.uid()) IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No perteneces a este negocio.', DETAIL = 'not_business_member';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(t.claim ORDER BY t.created_at DESC, t.id), '[]'::jsonb) FROM (
    SELECT c.id, c.created_at, jsonb_build_object('claim_id', c.id, 'ride_id', c.ride_id, 'kind', c.kind, 'description', c.description, 'status', c.status,
        'opened_by_name', u.full_name, 'created_at', c.created_at, 'answer', c.answer, 'closed_at', c.closed_at,
        'dropoff_address', r.dropoff_address) AS claim
      FROM public.business_claims c JOIN public.rides r ON r.id = c.ride_id LEFT JOIN public.users u ON u.id = c.opened_by
     WHERE c.corporate_account_id = p_account_id AND (p_ride_id IS NULL OR c.ride_id = p_ride_id)
       AND public._business_access(c.ride_id) IS NOT NULL
       AND (c.kind <> 'charge' OR public._business_access(c.ride_id) = 'admin')
     ORDER BY c.created_at DESC, c.id LIMIT 200) t);
END;
$function$;

-- For the panel: the ones without an answer, or the ones of one shipment.
CREATE OR REPLACE FUNCTION public.ops_business_claims(p_ride_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_ops_staff() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Solo el equipo de TriciGo puede ver los reclamos.', DETAIL = 'not_ops_staff';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(t.claim ORDER BY t.created_at, t.id), '[]'::jsonb) FROM (
    SELECT c.id, c.created_at, jsonb_build_object('claim_id', c.id, 'ride_id', c.ride_id, 'business_id', c.corporate_account_id, 'business_name', a.name,
        'kind', c.kind, 'description', c.description, 'status', c.status, 'opened_by', c.opened_by, 'opened_by_name', u.full_name,
        'opened_by_phone', u.phone, 'created_at', c.created_at, 'handled_by', c.handled_by, 'answer', c.answer, 'closed_at', c.closed_at,
        'driver_id', r.driver_id, 'dropoff_address', r.dropoff_address) AS claim
      FROM public.business_claims c JOIN public.rides r ON r.id = c.ride_id JOIN public.corporate_accounts a ON a.id = c.corporate_account_id
      LEFT JOIN public.users u ON u.id = c.opened_by
     WHERE CASE WHEN p_ride_id IS NULL THEN c.status IN ('open', 'reviewing') ELSE c.ride_id = p_ride_id END
     ORDER BY c.created_at, c.id LIMIT 200) t);
END;
$function$;

-- p_expected_status is the one the panel shows. The business reads the answer. No money moves here.
CREATE OR REPLACE FUNCTION public.ops_answer_business_claim(p_claim_id uuid, p_expected_status text, p_status text, p_answer text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_answer text := NULLIF(btrim(replace(COALESCE(p_answer, ''), chr(13), '')), '');
  v_claim  public.business_claims;
  v_ride   public.rides;
BEGIN
  IF v_uid IS NULL OR NOT public.is_ops_staff() THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Solo el equipo de TriciGo puede responder un reclamo.', DETAIL = 'not_ops_staff';
  ELSIF p_status IS NULL OR p_status NOT IN ('reviewing', 'resolved', 'rejected') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese estado no existe.', DETAIL = 'invalid_state';
  ELSIF p_status <> 'reviewing' AND char_length(COALESCE(v_answer, '')) NOT BETWEEN 5 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Escribe la respuesta para el negocio, entre 5 y 2000 letras.', DETAIL = 'claim_answer_required';
  END IF;
  SELECT * INTO v_claim FROM public.business_claims c WHERE c.id = p_claim_id FOR UPDATE;
  IF v_claim.id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese reclamo no existe.', DETAIL = 'claim_not_found';
  END IF;
  SELECT * INTO v_ride FROM public.rides r WHERE r.id = v_claim.ride_id;
  IF public._business_own_ride(v_ride) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No puedes responder un reclamo de un envío o de un negocio en el que participas.', DETAIL = 'self_action';
  ELSIF v_claim.status IS DISTINCT FROM p_expected_status OR v_claim.status IN ('resolved', 'rejected') OR v_claim.status = p_status THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Este reclamo cambió. Vuelve a abrirlo.', DETAIL = 'claim_changed', HINT = v_claim.status;
  END IF;

  UPDATE public.business_claims SET status = p_status, handled_by = v_uid, answer = CASE WHEN p_status = 'reviewing' THEN answer ELSE v_answer END,
         closed_at = CASE WHEN p_status = 'reviewing' THEN NULL ELSE now() END
   WHERE id = p_claim_id;
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
  VALUES (v_uid, 'business_claim', 'business_claim', p_claim_id::text, v_answer, jsonb_build_object('status', v_claim.status),
          jsonb_build_object('status', p_status, 'ride_id', v_claim.ride_id));
  PERFORM public._business_tell('business_claim', v_claim.corporate_account_id, v_claim.ride_id, CASE WHEN v_claim.kind <> 'charge' THEN v_claim.opened_by END,
    CASE WHEN p_status = 'reviewing' THEN 'Estamos revisando tu reclamo' ELSE 'Respondimos tu reclamo' END,
    CASE WHEN p_status = 'reviewing' THEN 'Te avisamos cuando tengamos una respuesta.' ELSE 'Lee la respuesta en los envíos de tu negocio.' END);
  RETURN jsonb_build_object('claim_id', p_claim_id, 'status', p_status);
END;
$function$;

-- 5. The live bodies, each changed in one thing. -------------------------------------------------------
DO $patch$
DECLARE
  r     record;
  v_def text;
  v_md5 text;
  i     integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    -- The refund of a dispute goes to who paid.
    ('public.process_dispute_refund(uuid,uuid,integer,text,text)', 'b0663f88ef8b7867010e3ec1c6b796dd', 'fd126ce74f2995fca90502280b98a24f',
     ARRAY[$x$  IF p_refund_amount_trc > 0 THEN
$x$], 1,
     ARRAY[$x$  IF p_refund_amount_trc > 0 AND public._business_ride(v_ride.id) THEN
    -- 00875: the business paid this shipment, not the person who asked for it. The dispute is the key: one refund.
    v_txn_id := (public._business_correct(v_ride.id, p_refund_amount_trc, NULL,
      COALESCE(NULLIF(btrim(p_resolution_notes), ''), 'Disputa: ' || p_resolution), p_dispute_id, NULL, p_dispute_id)).ledger_transaction_id;
  ELSIF p_refund_amount_trc > 0 THEN
$x$]),
    -- What TriciGo earned: not what a business still owes, or was forgiven.
    ('public.get_platform_earnings()', '115e9eba6603191db52ddbd56e0f7d88', '96e9b62a4aa48bb6f09c82d9fa878621',
     ARRAY[$x$SUM(rps.commission_amount)$x$, $x$      JOIN public._panel_real_rides() r ON r.id = rps.ride_id
$x$], 3,
     ARRAY[$x$SUM(rps.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0))$x$, $x$      JOIN public._panel_real_rides() r ON r.id = rps.ride_id
      LEFT JOIN public.business_extras x ON x.ride_id = r.id  -- 00875
$x$]),
    ('public.get_admin_dashboard_metrics()', '0c7ede326a3e45b73903561a19c57ff3', '1f1a9ca6e1ebaa54f6cb4e77f3a80d1a',
     ARRAY[$x$SUM(rps.commission_amount)$x$, $x$    JOIN public._panel_real_rides() r ON r.id = rps.ride_id
$x$], 1,
     ARRAY[$x$SUM(rps.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0))$x$, $x$    JOIN public._panel_real_rides() r ON r.id = rps.ride_id
    LEFT JOIN public.business_extras x ON x.ride_id = r.id  -- 00875
$x$]),
    ('public._team_digest_totals(date)', 'cfc76615b07ff5415740ab3e123fef9f', 'c45d987e10f00e48c63f0e8be29b3f4e',
     ARRAY[$x$sum(s.commission_amount)$x$, $x$     JOIN completed c ON c.id = s.ride_id WHERE$x$], 1,
     ARRAY[$x$sum(s.commission_amount - COALESCE(x.amount_cup - x.paid_cup + x.forgiven_cup, 0))$x$, $x$     JOIN completed c ON c.id = s.ride_id
     LEFT JOIN public.business_extras x ON x.ride_id = s.ride_id  -- 00875
     WHERE$x$]),
    -- The statement says which shipment was corrected.
    ('public.get_business_statement(uuid,integer,timestamptz,uuid)', 'cebfcf5da44b48f6095a436246503c98', 'af34efcf7e2ca702faec98c25f47005a',
     ARRAY[$x$CASE WHEN left(t.reference_type, 13) = 'business_hold' THEN$x$], 1,
     ARRAY[$x$CASE WHEN left(t.reference_type, 13) = 'business_hold' OR t.reference_type = 'business_correction' THEN$x$]),
    -- The driver cannot deliver: who answers for the shipment has 30 minutes to decide, and is always told.
    ('public._business_parcel_tell_shop(public.rides,text,text)', 'f1a79241cbeaabe9eea6af8462e0c8c2', '82b557728d553285b2b39abed1438ca5',
     ARRAY[$x$ORDER BY e.user_id LIMIT 20 LOOP$x$], 1,
     ARRAY[$x$-- 00875: who answers for it first, whatever their id: the rest are cut at 20.
                 ORDER BY (e.user_id = public._ride_contact(p_ride.id, p_ride.customer_id)) DESC, e.user_id LIMIT 20 LOOP$x$]),
    -- The trail of a parcel stays while somebody claims it, on the way out or on the way back.
    ('public.prune_business_parcel_events(integer)', '67b597882088da8a9899fb34d30687f5', '81b5d2937ed90748d5687d32609e760d',
     ARRAY[$x$              OR EXISTS (SELECT 1 FROM public.business_extras x WHERE x.ride_id = leg.id AND x.paid_cup < x.amount_cup)
$x$], 1,
     ARRAY[$x$              OR EXISTS (SELECT 1 FROM public.business_claims c WHERE c.ride_id = leg.id AND c.status IN ('open', 'reviewing'))  -- 00875
              OR EXISTS (SELECT 1 FROM public.business_extras x WHERE x.ride_id = leg.id AND x.paid_cup < x.amount_cup)
$x$])
  ) AS t(fn, before_md5, after_md5, old_text, times, new_text)
  LOOP
    IF to_regprocedure(r.fn) IS NULL THEN
      RAISE EXCEPTION '00875: % is missing', r.fn;
    END IF;
    -- Without the carriage returns a copy pasted from Windows brings.
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 = r.before_md5 THEN
      FOR i IN 1 .. cardinality(r.old_text) LOOP
        IF (length(v_def) - length(replace(v_def, replace(r.old_text[i], chr(13), ''), ''))) / length(replace(r.old_text[i], chr(13), '')) <> r.times THEN
          RAISE EXCEPTION '00875: a patched segment of % is not there % time(s)', r.fn, r.times;
        END IF;
        v_def := replace(v_def, replace(r.old_text[i], chr(13), ''), replace(r.new_text[i], chr(13), ''));
      END LOOP;
    ELSIF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00875: % has an unknown body (md5 %): start from it', r.fn, v_md5;
    END IF;
    EXECUTE v_def;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = r.fn::regprocedure;
    IF v_md5 <> r.after_md5 THEN
      RAISE EXCEPTION '00875: % was not changed as expected (md5 %)', r.fn, v_md5;
    END IF;
  END LOOP;
END
$patch$;

-- Who may call what. ------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._business_cost(uuid), public._business_own_ride(public.rides),
  public._business_tell(text, uuid, uuid, uuid, text, text),
  public._business_correct(uuid, integer, integer, text, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_correct_business_charge(uuid, integer, integer, text, uuid, uuid), public.get_business_charge(uuid),
  public.open_business_claim(uuid, text, text, uuid), public.get_business_claims(uuid, uuid), public.ops_business_claims(uuid),
  public.ops_answer_business_claim(uuid, text, text, text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_correct_business_charge(uuid, integer, integer, text, uuid, uuid), public.get_business_charge(uuid),
  public.open_business_claim(uuid, text, text, uuid), public.get_business_claims(uuid, uuid), public.ops_business_claims(uuid),
  public.ops_answer_business_claim(uuid, text, text, text)
  TO authenticated;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn oid;
BEGIN
  FOR v_fn IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND position(chr(13) IN p.prosrc) > 0
    AND p.proname IN ('_business_cost', '_business_own_ride', '_business_tell', '_business_correct', 'admin_correct_business_charge',
      'get_business_charge', 'open_business_claim', 'get_business_claims', 'ops_business_claims', 'ops_answer_business_claim')
  LOOP
    EXECUTE replace(pg_get_functiondef(v_fn), chr(13), '');
  END LOOP;
END
$crlf$;

-- Assert the end state. ---------------------------------------------------------------------------------
DO $check$
DECLARE
  c_app CONSTANT text[] := ARRAY['admin_correct_business_charge', 'get_business_charge', 'open_business_claim', 'get_business_claims',
    'ops_business_claims', 'ops_answer_business_claim'];
  c_all CONSTANT text[] := c_app || ARRAY['_business_cost', '_business_own_ride', '_business_tell', '_business_correct'];
  r record;
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (c_all)) <> cardinality(c_all) THEN
    RAISE EXCEPTION '00875: a function is missing, or exists twice and PostgREST cannot choose';
  END IF;
  FOR r IN SELECT p.oid::regprocedure AS fn, p.prosecdef, p.proname = ANY (c_app) AS for_app,
                  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_x, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_x
             FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (c_all) LOOP
    IF r.anon_x OR r.auth_x <> r.for_app OR NOT r.prosecdef THEN
      RAISE EXCEPTION '00875: wrong permissions on %', r.fn;
    END IF;
  END LOOP;
  FOR r IN SELECT c.oid, c.relname, c.relrowsecurity FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
            AND c.relname IN ('business_claims', 'business_corrections', 'business_extras') LOOP
    IF NOT r.relrowsecurity OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = r.oid)
       OR has_table_privilege('anon', r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') OR has_table_privilege('authenticated', r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
       OR NOT has_table_privilege('service_role', r.oid, 'SELECT') THEN
      RAISE EXCEPTION '00875: % is open to the apps, or closed to the server', r.relname;
    END IF;
  END LOOP;
END
$check$;

RESET lock_timeout;
