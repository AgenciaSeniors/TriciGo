-- 00799_referral_review_and_frozen_quests.sql
--
-- What the panel needs to review a referral, from the server, and a stop for driver quests
-- (TG-142, decisions D13 and D09, Eduardo, 2026-12-20).
--
-- D13. /referrals showed referrals.bonus_amount for every row. For a pending one that is the value
-- stored when the code was applied (500), not what admin_reward_referral pays: on 2026-12-23, 12 of
-- the 33 pending ones had an approved driver as invitee, whose reward is referral_bonus_driver_cup
-- (1000). admin_referral_review(ids) returns, for up to 100 referrals:
--   crossed_referral_id, crossed_status  the referral in the other direction (A invited B and B
--                                        invited A), wherever it is in the table. Both sides show it,
--                                        for a person to review. Nothing is invalidated by itself.
--   pending_days                         complete periods of 24 hours since it was created
--   referrer_cup, invitee_cup            pending: what admin_reward_referral would pay each one now;
--                                        rewarded: what the ledger says the referrer got
--   phone_rewarded                       the invitee's confirmed phone already earned a referral
--                                        reward (00658): admin_reward_referral would refuse
--   invitee_rides                        completed rides of the invitee that count for the reward,
--                                        by the rules of the two payout triggers (00615, 00631)
-- It only reads. admin_reward_referral does not change: the panel asks here and shows the answer.
-- Admins, marketing and operators, the roles that open the page (their policies on referrals: 00642
-- and 00668).
--
-- D09. Nothing pays driver_quests.reward_cup, and the driver app shows it as "+N CUP". The panel no
-- longer creates a quest or turns one on, and this trigger says the same to a tab opened before:
-- a client can only turn a quest off. Progress and past quests stay. The service role and SQL pass,
-- so the migration that builds the payout can drop the trigger. driver_quests was created by hand
-- in production (no migration creates it): without the table that part is skipped.
--
-- No row changes and no money moves. Rehearsal: supabase/tests/00799/run.sh (none: RED; with this
-- file: GREEN, applied twice).

-- 1. The review of a referral --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_referral_review(p_referral_ids uuid[])
RETURNS TABLE (referral_id uuid, crossed_referral_id uuid, crossed_status text, pending_days integer,
               referrer_cup integer, invitee_cup integer, phone_rewarded boolean, invitee_rides integer)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  -- 00604: rows of deleted accounts point here. Two different people behind it are not a cross.
  c_deleted constant uuid := '00000000-0000-0000-0000-000000000099';
  v_rate numeric;
  v_bonus numeric;
  v_bonus_driver numeric;
  v_welcome numeric;
  v_welcome_driver numeric;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Solo el equipo del panel puede revisar los referidos.',
      DETAIL = 'referral_review_forbidden';
  END IF;
  IF cardinality(p_referral_ids) > 100 THEN
    RAISE EXCEPTION USING
      ERRCODE = '22023',
      MESSAGE = 'Se revisan como mucho 100 referidos a la vez.',
      DETAIL = 'referral_review_too_many';
  END IF;

  -- The same keys, defaults and conversion as admin_reward_referral (00658).
  v_rate := public.get_current_exchange_rate();
  v_bonus := public.get_platform_config_numeric('referral_bonus_cup', 500);
  v_bonus_driver := public.get_platform_config_numeric('referral_bonus_driver_cup', 0);
  v_welcome := public.get_platform_config_numeric('referral_welcome_bonus_cup', 0);
  v_welcome_driver := public.get_platform_config_numeric('referral_welcome_bonus_driver_cup', 0);

  RETURN QUERY
  SELECT r.id,
         x.id,
         x.status::text,
         CASE WHEN r.status = 'pending'
              THEN GREATEST(floor(extract(epoch FROM now() - r.created_at) / 86400), 0)::integer END,
         CASE r.status
              WHEN 'pending' THEN public.cup_to_trc_centavos(GREATEST(
                CASE WHEN v_bonus_driver > 0 AND i.approved_driver THEN v_bonus_driver ELSE v_bonus END, 0)::integer, v_rate)
              WHEN 'rewarded' THEN COALESCE(paid.amount, r.bonus_amount) END,
         CASE WHEN r.status = 'pending' THEN public.cup_to_trc_centavos(GREATEST(
                CASE WHEN v_welcome_driver > 0 AND i.approved_driver THEN v_welcome_driver ELSE v_welcome END, 0)::integer, v_rate) END,
         r.status = 'pending' AND public._reward_claim_status(r.referee_id, 'referral_referee') = 'taken',
         (i.as_passenger + i.as_driver)::integer
    FROM public.referrals r
    LEFT JOIN LATERAL (
      SELECT o.id, o.status
        FROM public.referrals o
       WHERE o.referrer_id = r.referee_id AND o.referee_id = r.referrer_id
         AND c_deleted NOT IN (r.referrer_id, r.referee_id)
       ORDER BY o.created_at, o.id
       LIMIT 1
    ) x ON true
    LEFT JOIN LATERAL (
      SELECT sum(e.amount)::integer AS amount
        FROM public.ledger_entries e
       WHERE e.transaction_id = r.transaction_id AND e.amount > 0
    ) paid ON r.status = 'rewarded'
    CROSS JOIN LATERAL (
      SELECT EXISTS (SELECT 1 FROM public.driver_profiles d
                      WHERE d.user_id = r.referee_id AND d.status = 'approved') AS approved_driver,
             -- A ride driven by either of the two proves nothing.
             (SELECT count(*) FROM public.rides q
               WHERE q.customer_id = r.referee_id AND q.status = 'completed' AND q.driver_id IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM public.driver_profiles d
                                  WHERE d.id = q.driver_id AND d.user_id IN (r.referrer_id, r.referee_id))) AS as_passenger,
             -- Nor does one asked for by either of them.
             (SELECT count(*) FROM public.rides q
                JOIN public.driver_profiles d ON d.id = q.driver_id
               WHERE d.user_id = r.referee_id AND q.status = 'completed'
                 AND q.customer_id NOT IN (r.referrer_id, r.referee_id)) AS as_driver
    ) i
   WHERE r.id = ANY (p_referral_ids);
END;
$function$;

-- 2. Quests: a client can only turn one off --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_driver_quests_frozen()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  -- Only direct client writes (PostgREST): inside a SECURITY DEFINER function, a migration or the
  -- service role, current_user is somebody else. So this function must stay SECURITY INVOKER.
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.is_active IS FALSE
     AND to_jsonb(NEW) - 'is_active' = to_jsonb(OLD) - 'is_active' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING
    ERRCODE = 'P0001',
    MESSAGE = 'Las misiones están congeladas: todavía nada paga la recompensa. Solo puedes desactivar una.',
    DETAIL = 'quests_frozen';
END;
$function$;

DO $quests$
BEGIN
  IF to_regclass('public.driver_quests') IS NULL THEN
    RAISE NOTICE '00799: public.driver_quests does not exist; its trigger is skipped';
    RETURN;
  END IF;
  CREATE OR REPLACE TRIGGER driver_quests_frozen
    BEFORE INSERT OR UPDATE OR DELETE ON public.driver_quests
    FOR EACH ROW EXECUTE FUNCTION public.tg_driver_quests_frozen();
END
$quests$;

-- 3. Privileges ------------------------------------------------------------------------------------
-- The review asks for a signed-in panel account, so only authenticated runs it.
REVOKE ALL ON FUNCTION public.admin_referral_review(uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_referral_review(uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION public.tg_driver_quests_frozen() FROM PUBLIC, anon, authenticated, service_role;

-- 4. Checks ----------------------------------------------------------------------------------------
DO $assert$
DECLARE
  v_fn constant regprocedure := 'public.admin_referral_review(uuid[])'::regprocedure;
BEGIN
  IF NOT (SELECT p.prosecdef AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""']
            FROM pg_catalog.pg_proc p WHERE p.oid = v_fn) THEN
    RAISE EXCEPTION '00799: admin_referral_review is not STABLE SECURITY DEFINER with an empty search_path';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('service_role', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00799: the wrong role can run admin_referral_review';
  END IF;
  IF (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = 'public.tg_driver_quests_frozen()'::regprocedure) THEN
    RAISE EXCEPTION '00799: tg_driver_quests_frozen must be SECURITY INVOKER, or it lets every client pass';
  END IF;
  IF to_regclass('public.driver_quests') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_trigger t
        WHERE t.tgrelid = to_regclass('public.driver_quests') AND t.tgname = 'driver_quests_frozen' AND t.tgenabled <> 'D') THEN
    RAISE EXCEPTION '00799: the trigger driver_quests_frozen is missing or off';
  END IF;
END
$assert$;

NOTIFY pgrst, 'reload schema';
