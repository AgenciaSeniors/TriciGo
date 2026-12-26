-- ============================================================
-- 00845 (TG-445, slice S4 of TG-5) — the money of a pilot business is its own
--
-- WHY
--   The money of a company is the corporate_cash wallet of the person who created it, so two
--   shops of one owner spend from the same wallet, a refund of one is taken from the other, and
--   the wallet goes to the platform if that person deletes their account. And a shop in Havana
--   cannot put money in: both card functions refuse Cuba, and admin_adjust_wallet credits a
--   person. (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P1-2 and P2-4.)
--
-- WHAT (Eduardo's answers D1 and D2)
--   1. wallet_accounts.corporate_account_id: a business has rows of its own, with no user. The
--      available one is a corporate_cash row, so it follows the dollar like any recharge: the
--      anchor trigger and the nightly job already cover that type. It can never go below zero.
--      The reserved one (business_hold, fixed CUP) arrives with the holds in 00847; its value of
--      the enum is added here because Postgres cannot use a new value in the transaction that
--      adds it.
--   2. admin_credit_business(): a platform admin credits a pilot business against a payment
--      already received, with its reference and its receipt. One credit per payment reference in
--      all of TriciGo. The same call again returns the first credit, so a lost answer is safe.
--   3. get_corporate_balance(): for a pilot business, its own account. The pages and the panel
--      already read this function. get_business_statement(): its movements, for its admins.
--   4. Doors: a card recharge for a pilot business is refused before the provider is called
--      (it would credit the wallet of the creator), and a company with one in course cannot
--      enter; a business cannot leave the pilot with money in its account; its creator, or its only admin, cannot delete their account.
--
-- Nothing is moved from any existing wallet and nobody is enrolled. Patched in place, md5-guarded:
-- get_corporate_balance (00624, 00668), prepare_account_deletion (00657) and admin_set_business_pilot
-- (00840). Rehearsal: supabase/tests/00845/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

ALTER TYPE public.wallet_account_type ADD VALUE IF NOT EXISTS 'business_hold';

-- 1. The account of a business. ---------------------------------------------
ALTER TABLE public.wallet_accounts
  ADD COLUMN IF NOT EXISTS corporate_account_id uuid REFERENCES public.corporate_accounts(id);
COMMENT ON COLUMN public.wallet_accounts.corporate_account_id IS
  '00845: the pilot business this account belongs to. user_id is NULL then. corporate_cash = available, follows the dollar; business_hold = reserved, fixed CUP.';

DO $constraints$
BEGIN
  -- account_type::text: the new value of the enum cannot be named in this transaction.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.wallet_accounts'::regclass
                                               AND conname = 'wallet_accounts_business_shape') THEN
    ALTER TABLE public.wallet_accounts ADD CONSTRAINT wallet_accounts_business_shape
      CHECK (corporate_account_id IS NULL
             OR (user_id IS NULL AND account_type::text IN ('corporate_cash', 'business_hold')));
  END IF;
  -- No credit: whatever writes it, a business never owes.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.wallet_accounts'::regclass
                                               AND conname = 'wallet_accounts_business_not_negative') THEN
    ALTER TABLE public.wallet_accounts ADD CONSTRAINT wallet_accounts_business_not_negative
      CHECK (corporate_account_id IS NULL OR balance >= 0);
  END IF;
END
$constraints$;

-- UNIQUE (user_id, account_type) stays as it is: ensure_wallet_account() depends on it, and it
-- does not compare rows without a user.
CREATE UNIQUE INDEX IF NOT EXISTS wallet_accounts_business_key
  ON public.wallet_accounts (corporate_account_id, account_type) WHERE corporate_account_id IS NOT NULL;

-- The account of a business, created the first time it is needed.
CREATE OR REPLACE FUNCTION public._business_wallet(p_account_id uuid, p_type public.wallet_account_type)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  SELECT w.id INTO v_id FROM public.wallet_accounts w
   WHERE w.corporate_account_id = p_account_id AND w.account_type = p_type;
  IF v_id IS NULL THEN
    INSERT INTO public.wallet_accounts (corporate_account_id, account_type, balance, held_balance, currency, anchor_usd_cents)
    VALUES (p_account_id, p_type, 0, 0, 'TRC', CASE WHEN p_type = 'corporate_cash' THEN 0 END)
    ON CONFLICT (corporate_account_id, account_type) WHERE corporate_account_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN  -- somebody created it in between
      SELECT w.id INTO v_id FROM public.wallet_accounts w
       WHERE w.corporate_account_id = p_account_id AND w.account_type = p_type;
    END IF;
  END IF;
  RETURN v_id;
END;
$function$;

-- 2. The credit by staff. ------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_credits (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_account_id  uuid NOT NULL REFERENCES public.corporate_accounts(id),
  amount_cup            integer NOT NULL CHECK (amount_cup > 0),
  exchange_rate         numeric NOT NULL CHECK (exchange_rate > 0),
  payment_reference     text NOT NULL,
  payment_reference_key text NOT NULL UNIQUE,
  receipt               text NOT NULL,
  ledger_transaction_id uuid NOT NULL UNIQUE REFERENCES public.ledger_transactions(id) DEFERRABLE INITIALLY DEFERRED,
  credited_by           uuid NOT NULL REFERENCES public.users(id),
  created_at            timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_credits IS
  '00845: money a pilot business paid TriciGo and staff credited, one row per payment received. Written only by admin_credit_business().';
CREATE INDEX IF NOT EXISTS business_credits_account_idx ON public.business_credits (corporate_account_id, created_at DESC);
ALTER TABLE public.business_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_credits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_credits TO service_role;

CREATE OR REPLACE FUNCTION public.admin_credit_business(
  p_account_id uuid, p_amount_cup integer, p_payment_reference text, p_receipt text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_reference text := btrim(COALESCE(p_payment_reference, ''));
  v_receipt   text := btrim(COALESCE(p_receipt, ''));
  v_key       text := upper(regexp_replace(COALESCE(p_payment_reference, ''), '[^[:alnum:]]', '', 'g'));
  v_rate      numeric;
  v_wallet    uuid;
  v_balance   integer;
  v_tx        uuid := gen_random_uuid();
  v_credit    public.business_credits;
BEGIN
  IF v_uid IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de TriciGo puede acreditar saldo a un negocio.', DETAIL = 'not_admin';
  END IF;
  IF p_amount_cup IS NULL OR p_amount_cup <= 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Escribe un monto en CUP mayor que cero.', DETAIL = 'invalid_amount';
  END IF;
  IF p_amount_cup > 10000000 THEN  -- as the panel's adjust balance: a zero too many is not a credit
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Es demasiado para un solo crédito: revisa los ceros.', DETAIL = 'invalid_amount';
  END IF;
  IF length(v_key) < 4 OR length(v_reference) > 200 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Escribe la referencia del pago recibido, con al menos cuatro letras o números.',
      DETAIL = 'payment_reference_required';
  END IF;
  IF length(v_receipt) < 3 OR length(v_receipt) > 500 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Escribe el número del recibo o dónde está guardado.', DETAIL = 'receipt_required';
  END IF;

  -- Leaving the pilot waits for this, and this waits for it.
  PERFORM 1 FROM public.business_pilot_accounts b
   WHERE b.corporate_account_id = p_account_id AND b.enrolled FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esta empresa no está en el piloto de negocios.', DETAIL = 'business_not_in_pilot';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.corporate_accounts ca WHERE ca.id = p_account_id AND ca.status = 'approved') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa no está aprobada.', DETAIL = 'corporate_not_approved';
  END IF;
  IF EXISTS (SELECT 1 FROM public.corporate_accounts ca WHERE ca.id = p_account_id AND ca.created_by = v_uid)
     OR EXISTS (SELECT 1 FROM public.corporate_employees ce
                WHERE ce.corporate_account_id = p_account_id AND ce.user_id = v_uid AND ce.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No puedes acreditar saldo a una empresa a la que perteneces.', DETAIL = 'self_action';
  END IF;

  v_wallet := public._business_wallet(p_account_id, 'corporate_cash');

  -- A payment that was credited is answered with its credit, whatever the rate is now.
  SELECT * INTO v_credit FROM public.business_credits c WHERE c.payment_reference_key = v_key;
  IF v_credit.id IS NULL THEN
    -- The balance follows the dollar: without a rate of today the credit would buy the wrong dollars.
    v_rate := public.get_fresh_exchange_rate();
    IF v_rate IS NULL OR v_rate <= 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'No hay una tasa del dólar de hoy. Espera a que se actualice y vuelve a intentarlo.',
        DETAIL = 'fx_unavailable';
    END IF;

    -- The reference decides who credits: a second call waits here for the first one to finish.
    INSERT INTO public.business_credits
      (corporate_account_id, amount_cup, exchange_rate, payment_reference, payment_reference_key, receipt, ledger_transaction_id, credited_by)
    VALUES (p_account_id, p_amount_cup, v_rate, v_reference, v_key, v_receipt, v_tx, v_uid)
    ON CONFLICT (payment_reference_key) DO NOTHING
    RETURNING * INTO v_credit;
    IF v_credit.id IS NULL THEN
      SELECT * INTO v_credit FROM public.business_credits c WHERE c.payment_reference_key = v_key;
    END IF;
  END IF;

  IF v_credit.ledger_transaction_id IS DISTINCT FROM v_tx THEN
    IF v_credit.corporate_account_id IS DISTINCT FROM p_account_id OR v_credit.amount_cup IS DISTINCT FROM p_amount_cup THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Esa referencia de pago ya se usó para otro crédito.', DETAIL = 'payment_reference_used';
    END IF;
    SELECT w.balance INTO v_balance FROM public.wallet_accounts w WHERE w.id = v_wallet;
    RETURN jsonb_build_object('credit_id', v_credit.id, 'amount_cup', v_credit.amount_cup,
      'exchange_rate', v_credit.exchange_rate, 'balance_cup', v_balance, 'repeated', true);
  END IF;

  INSERT INTO public.ledger_transactions
    (id, idempotency_key, type, status, reference_type, reference_id, description, metadata, created_by)
  VALUES (v_tx, 'business_credit:' || v_credit.id, 'recharge', 'posted', 'business_credit', p_account_id,
          'Saldo acreditado por TriciGo',
          jsonb_build_object('exchange_rate', v_rate, 'anchor_directives', jsonb_build_array(
            jsonb_build_object('account_id', v_wallet, 'anchor_usd_cents_delta', p_amount_cup / v_rate * 100))),
          v_uid);

  SELECT w.balance INTO v_balance FROM public.wallet_accounts w WHERE w.id = v_wallet FOR UPDATE;
  -- Half of what the column holds: the nightly job has to be able to raise it.
  IF v_balance::bigint + p_amount_cup > 1000000000 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El saldo del negocio no puede ser tan grande.', DETAIL = 'invalid_amount';
  END IF;
  UPDATE public.wallet_accounts SET balance = balance + p_amount_cup, updated_at = now()
   WHERE id = v_wallet RETURNING balance INTO v_balance;
  INSERT INTO public.ledger_entries (transaction_id, account_id, amount, balance_after)
  VALUES (v_tx, v_wallet, p_amount_cup, v_balance);

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, new_values)
  VALUES (v_uid, 'business_credit', 'corporate_account', p_account_id::text, v_receipt,
          jsonb_build_object('credit_id', v_credit.id, 'amount_cup', p_amount_cup, 'exchange_rate', v_rate,
                             'payment_reference', v_reference, 'balance_cup', v_balance));

  RETURN jsonb_build_object('credit_id', v_credit.id, 'amount_cup', p_amount_cup,
    'exchange_rate', v_rate, 'balance_cup', v_balance, 'repeated', false);
END;
$function$;

-- 3. The movements of a business, for its admins. ----------------------------------
CREATE OR REPLACE FUNCTION public.get_business_statement(
  p_account_id uuid, p_limit integer DEFAULT 50, p_before timestamptz DEFAULT NULL, p_before_id uuid DEFAULT NULL)
 RETURNS TABLE(entry_id uuid, created_at timestamptz, kind text, amount_cup integer, balance_after integer, reference text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT (public.is_admin() OR public.is_corp_admin(p_account_id)) THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador del negocio puede ver sus movimientos.', DETAIL = 'not_corporate_admin';
  END IF;
  RETURN QUERY
    SELECT e.id, e.created_at,
           CASE WHEN t.reference_type = 'business_credit' THEN 'credit'
                WHEN t.type = 'fx_revaluation' THEN 'exchange_rate'
                ELSE COALESCE(t.reference_type, t.type::text) END,
           e.amount, e.balance_after,
           COALESCE(c.payment_reference, CASE WHEN left(t.reference_type, 13) = 'business_hold' THEN t.reference_id::text END)
    FROM public.wallet_accounts w
    JOIN public.ledger_entries e ON e.account_id = w.id
    JOIN public.ledger_transactions t ON t.id = e.transaction_id
    LEFT JOIN public.business_credits c ON c.ledger_transaction_id = t.id
    WHERE w.corporate_account_id = p_account_id AND w.account_type = 'corporate_cash'
      AND (p_before IS NULL OR (e.created_at, e.id) < (p_before, COALESCE(p_before_id, '00000000-0000-0000-0000-000000000000'::uuid)))
    ORDER BY e.created_at DESC, e.id DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
END;
$function$;

-- 4. A card recharge would credit the creator's wallet, not the business. ------------
CREATE OR REPLACE FUNCTION public.tg_payment_intents_pilot_no_card()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.corporate_account_id IS NOT NULL AND public._business_pilot_enrolled(NEW.corporate_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio no se recarga con tarjeta. Escríbele a TriciGo para acreditar su saldo.',
      DETAIL = 'corporate_pilot_no_card';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER payment_intents_pilot_no_card
  BEFORE INSERT ON public.payment_intents
  FOR EACH ROW EXECUTE FUNCTION public.tg_payment_intents_pilot_no_card();

-- Who may call what. -----------------------------------------------------------------
REVOKE ALL ON FUNCTION public._business_wallet(uuid, public.wallet_account_type) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_credit_business(uuid, integer, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_business_statement(uuid, integer, timestamptz, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tg_payment_intents_pilot_no_card() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_wallet(uuid, public.wallet_account_type) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_credit_business(uuid, integer, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_business_statement(uuid, integer, timestamptz, uuid) TO authenticated, service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_wallet(uuid,public.wallet_account_type)',
    'public.admin_credit_business(uuid,integer,text,text)', 'public.get_business_statement(uuid,integer,timestamptz,uuid)',
    'public.tg_payment_intents_pilot_no_card()']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- 5. The three live functions. -----------------------------------------------------------
DO $patch$
DECLARE
  v_name text;
  v_old  text;
  v_new  text;
  v_at   text;
  v_add  text;
  v_md5  text;
  v_def  text;
BEGIN
  FOR v_name, v_old, v_new, v_at, v_add IN VALUES
    -- The balance the pages and the panel read.
    ('public.get_corporate_balance(uuid)', 'b607f588cce860b868a53755ecbbcd7a', 'e0cbbd7665a597b4d4a5faeda096bd19',
     $a$  -- The company's money is its creator's corporate_cash wallet.
$a$, $b$  -- 00845: a business of the pilot has its own account, not its creator's wallet.
  IF public._business_pilot_enrolled(p_account_id) THEN
    RETURN QUERY
      SELECT coalesce(sum(w.balance) FILTER (WHERE w.account_type = 'corporate_cash'), 0)::integer,
             coalesce(sum(w.balance) FILTER (WHERE w.account_type = 'business_hold'), 0)::integer
      FROM public.wallet_accounts w WHERE w.corporate_account_id = p_account_id;
    RETURN;
  END IF;  -- 00845

$b$),
    -- Deleting an account.
    ('public.prepare_account_deletion(uuid)', 'be50db1caf210cc14aa3d72e3c252f0c', '155753c7de8682f6f050622f6b1d9c5b',
     $a$  SELECT -sum(w.balance) INTO v_debt
$a$, $b$  -- 00845: a business of the pilot never loses its owner, nor its last admin.
  IF EXISTS (SELECT 1 FROM public.business_pilot_accounts b
              JOIN public.corporate_accounts ca ON ca.id = b.corporate_account_id
             WHERE b.enrolled
               AND (ca.created_by = p_user_id
                    OR (EXISTS (SELECT 1 FROM public.corporate_employees e
                                 WHERE e.corporate_account_id = ca.id AND e.user_id = p_user_id
                                   AND e.role = 'admin' AND e.is_active)
                        AND NOT EXISTS (SELECT 1 FROM public.corporate_employees e
                                         WHERE e.corporate_account_id = ca.id
                                           -- nor the anonymous user, who keeps the row of somebody who left
                                           AND e.user_id NOT IN (p_user_id, '00000000-0000-0000-0000-000000000099')
                                           AND e.role = 'admin' AND e.is_active)))) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Administras un negocio con envíos de TriciGo. Escríbenos a soporte para pasarlo a otra persona antes de eliminar tu cuenta.',
      DETAIL = 'deletion_business';
  END IF;  -- 00845

$b$),
    -- Leaving the pilot.
    ('public.admin_set_business_pilot(uuid,boolean,text)', 'da4642215c2fedbdf82c18510060e9ae', 'c83ee7127ea97c19c2d23dbacd094cfe',
     $a$  v_was := public._business_pilot_enrolled(p_account_id);
$a$, $b$  -- 00845: with money in its account a business stays in: outside the pilot nothing spends it.
  -- The row first: a credit in course finishes before the balance is read.
  PERFORM 1 FROM public.business_pilot_accounts b WHERE b.corporate_account_id = p_account_id FOR NO KEY UPDATE;
  IF NOT p_enrolled AND EXISTS (SELECT 1 FROM public.wallet_accounts w
                                WHERE w.corporate_account_id = p_account_id
                                  -- a tenth of a cent is about 1 CUP: tonight it would be money
                                  AND (w.balance <> 0 OR w.anchor_usd_cents >= 0.1)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio tiene saldo. Tiene que quedar en cero antes de sacarlo del piloto.',
      DETAIL = 'business_has_money';
  END IF;
  -- A card recharge already open would credit the wallet of the creator.
  IF p_enrolled AND EXISTS (SELECT 1 FROM public.payment_intents pi
                             WHERE pi.corporate_account_id = p_account_id
                               AND pi.status IN ('created', 'pending', 'processing')
                               AND pi.created_at > now() - interval '2 hours') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa tiene una recarga con tarjeta en proceso. Vuelve a intentarlo en un par de horas.',
      DETAIL = 'business_payment_pending';
  END IF;  -- 00845

$b$)
  LOOP
    v_at := replace(v_at, chr(13), '');
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_name::regprocedure;
    IF v_md5 = v_old THEN
      v_def := pg_get_functiondef(v_name::regprocedure);
      IF (length(v_def) - length(replace(v_def, v_at, ''))) / length(v_at) <> 1 THEN
        RAISE EXCEPTION '00845: the patched segment is not exactly once in %', v_name;
      END IF;
      EXECUTE replace(v_def, v_at, replace(v_add, chr(13), '') || v_at);
    ELSIF v_md5 <> v_new THEN
      RAISE EXCEPTION '00845: % has an unknown body (md5 %): re-read it from prod and redo the patch', v_name, v_md5;
    END IF;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_name::regprocedure;
    IF v_md5 <> v_new THEN
      RAISE EXCEPTION '00845: the patched body of % has md5 %, expected %', v_name, v_md5, v_new;
    END IF;
  END LOOP;
END
$patch$;

-- Assert the end state. ------------------------------------------------------------------
DO $check$
DECLARE
  v_role text;
  v_priv text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.business_credits', v_priv) THEN
        RAISE EXCEPTION '00845: % has % on business_credits', v_role, v_priv;
      END IF;
    END LOOP;
    IF has_function_privilege(v_role, 'public._business_wallet(uuid,public.wallet_account_type)', 'EXECUTE')
       OR has_function_privilege(v_role, 'public.prepare_account_deletion(uuid)', 'EXECUTE') THEN
      RAISE EXCEPTION '00845: % can call a function of the server', v_role;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.admin_credit_business(uuid,integer,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_business_statement(uuid,integer,timestamptz,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00845: anon can call a function of the business account';
  END IF;
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.wallet_accounts'::regclass AND convalidated
        AND conname IN ('wallet_accounts_business_shape', 'wallet_accounts_business_not_negative')) <> 2 THEN
    RAISE EXCEPTION '00845: a constraint of the business account is missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.payment_intents'::regclass
                   AND tgname = 'payment_intents_pilot_no_card' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00845: the card recharge guard is missing or off';
  END IF;
END
$check$;

RESET lock_timeout;
