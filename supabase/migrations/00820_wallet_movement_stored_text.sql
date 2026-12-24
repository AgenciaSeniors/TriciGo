-- 00820_wallet_movement_stored_text.sql
--
-- TG-122: the TriciCoin history shows, with each movement, the text stored with it: the reference
-- of the ride ('Pago de viaje #1a2b3c4d'), the note the team wrote in an adjustment, the code of a
-- bonus. Eduardo decided it on 2026-12-23 knowing that the person reads the note as the team wrote it.
--
-- On 2026-12-24 he left out the technical ones ('Bonus cargo +5% (OTP validado + foto delivery)').
--
-- get_my_wallet_movements (00778) left it out on purpose. It returns one more field, `description`:
--   * the text of a movement of the caller's own personal wallet, the only rows the function has:
--     the owner check, the filters, the pages and the refusals are the ones of 00778;
--   * only when the movement comes from a place that writes for the person. The place is the first part
--     of the movement's idempotency key ('admin_adjust:…'), which every function that moves money sets
--     with its own name; the type and the reference do not tell the cargo bonus from the refund of a
--     dispute. The list is _wallet_movement_text_shown. A place that is not in it, a new one included,
--     gives NULL: its title and its amount are as always. A function that writes for the person joins
--     the list in its own migration;
--   * among the notes of an adjustment, not the ones that the team wrote for itself. Production has two
--     kinds, from July 2026: 'Reset bono inicial (…) antes de borrar perfil de conductor' (13) and one
--     with the key of another movement inside. They come from the same place as a note for the person,
--     so only here the words count: how a note starts, and a key in it. The panel now says, next to
--     the field, that the person reads it;
--   * NULL for a gift from one person to another. Its text is the sender's note, and 00778 already
--     returns it in gift_note, only to the two people of that gift. A gift that the team sends from the
--     panel (admin_send_gift, 00415) has no gift_note there: its text comes here;
--   * NULL when nothing is stored, and at most 500 characters (the limit of a gift's note, 00635).
-- What 00778 leaves out stays out: names, people's ids, balances, metadata, idempotency keys.
--
-- The return type changes, so the function is dropped and created again in this transaction, from the
-- body that is running: only the one of 00778 is accepted (md5), and only these three places change.
-- The grants are repeated, because a DROP loses them.
--
-- Idempotent. A copy with Windows line ends installs the same body, without carriage returns.

SET LOCAL lock_timeout = '5s';

DO $list$
BEGIN
  EXECUTE replace($sql$
CREATE OR REPLACE FUNCTION public._wallet_movement_text_shown(p_key text, p_words text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  -- Which movements show their stored text, by where they come from (00820). Not here, and why:
  --   * technical: cargo_bonus, account_deletion_zero, stripe_recharge_*, recharge_refund_*, recharge,
  --     tropipay, quota_*, stripe_quota_*, redemption_approve, cancel_fee (it ends in a code) and what
  --     the migrations moved (backfill_8c, tricicoin_*, 00300_*, 00386_*, cargo_bonus_relocate);
  --   * they only say what the title says: fx_reval, gift_reversal, cancel_penalty;
  --   * what one person wrote to another: gift (its note is gift_note) and p2p, from before the gifts.
  SELECT split_part(p_key, ':', 1) = ANY (ARRAY[
    -- the reference of a ride
    'ride_payment', 'ride_split_payment', 'ride_driver_credit', 'mixed_wallet_debit', 'mixed_driver_credit',
    'corporate_ride_payment', 'tropipay_ride', 'cash_commission', 'insurance_premium', 'dispute_refund', 'tip',
    -- why there is a credit, in words, without a ride's number
    'promo_subsidy', 'cancel_fee_driver', 'driver_approval_bonus',
    -- the code of a promotion
    'referral_bonus', 'referral_bonus_driver', 'referral_bonus_admin', 'referral_welcome', 'signup_driver_bonus',
    -- the note of the team: an adjustment, and a gift from the panel
    'admin_adjust', 'admin_gift'
  ])
  -- An adjustment whose note the team wrote for itself: a reset, or the key of another movement.
  AND NOT (
    split_part(p_key, ':', 1) = 'admin_adjust'
    AND (starts_with(lower(btrim(coalesce(p_words, ''), E' \t\r\n')), 'reset bono ')
         OR position('admin_adjust:' IN lower(coalesce(p_words, ''))) > 0)
  )
$function$;
$sql$, chr(13), '');
END
$list$;

DO $patch$
DECLARE
  c_fn      constant text := 'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)';
  c_old_md5 constant text := '1886f2d4635693a74fc372d5a00aa01c';
  c_new_md5 constant text := 'be946c51a4f2f945bc7f3ccddcf463f1';
  c_edits   constant text[] := ARRAY[
    'has_more boolean)',
    'has_more boolean, description text)',

    'lt.created_by AS creator,',
    'lt.created_by AS creator, lt.idempotency_key AS made_by, lt.description AS words,',

    'g.reversed,
         p.more',
    'g.reversed,
         p.more,
         -- 00820: the stored text, of the movements that write for the person.
         CASE WHEN public._wallet_movement_text_shown(p.made_by, p.words) THEN NULLIF(btrim(left(btrim(p.words, E'' \t\r\n''), 500), E'' \t\r\n''), '''') END'
  ];
  v_fn    regprocedure := to_regprocedure(c_fn);
  v_md5   text;
  v_def   text;
  v_owner text;
  v_from  text;
  v_to    text;
BEGIN
  IF v_fn IS NULL THEN
    RAISE EXCEPTION '00820: % does not exist: 00778 goes first', c_fn;
  END IF;
  SELECT md5(prosrc), pg_get_userbyid(proowner) INTO v_md5, v_owner FROM pg_proc WHERE oid = v_fn;
  IF v_md5 = c_new_md5 THEN
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM c_old_md5 THEN
    RAISE EXCEPTION '00820: % has an unknown body (md5 %), expected % (00778)', c_fn, v_md5, c_old_md5;
  END IF;

  v_def := pg_get_functiondef(v_fn);
  FOR i IN 1 .. array_length(c_edits, 1) / 2 LOOP
    v_from := replace(c_edits[2 * i - 1], chr(13), '');
    v_to := replace(c_edits[2 * i], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
      RAISE EXCEPTION '00820: % does not have "%" exactly once', c_fn, v_from;
    END IF;
    v_def := replace(v_def, v_from, v_to);
  END LOOP;

  EXECUTE 'DROP FUNCTION ' || c_fn;
  EXECUTE v_def;
  IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = to_regprocedure(c_fn)) IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION '00820: % was of % and is not any more', c_fn, v_owner;
  END IF;
END
$patch$;

REVOKE ALL ON FUNCTION public._wallet_movement_text_shown(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) IS
  '00778 and 00820 (TG-122): signed nonzero movements of one of the caller''s personal wallets, filtered '
  'and paged by (created_at, id), at most 1000 rows with has_more; or one received gift by transfer id. '
  'Each with its stored text when it writes for the person, by _wallet_movement_text_shown (a gift between two '
  'people, with its note instead). No peer ids, names, balances or metadata.';
COMMENT ON FUNCTION public._wallet_movement_text_shown(text, text) IS
  '00820 (TG-122): whether the history shows the stored text of a movement, by the first part of its idempotency key. '
  'A place that is not in the list is not shown, nor a note of an adjustment that the team wrote for itself.';

DO $check$
DECLARE
  c_fn   constant regprocedure := 'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)'::regprocedure;
  c_list constant regprocedure := 'public._wallet_movement_text_shown(text, text)'::regprocedure;
  v_md5 text;
  v_def boolean;
  v_vol "char";
  v_cfg text;
BEGIN
  SELECT md5(prosrc), prosecdef, provolatile, array_to_string(proconfig, ',')
    INTO v_md5, v_def, v_vol, v_cfg FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM 'be946c51a4f2f945bc7f3ccddcf463f1' THEN
    RAISE EXCEPTION '00820 check: % has md5 %', c_fn, v_md5;
  END IF;
  IF NOT v_def OR v_vol <> 's' OR v_cfg IS DISTINCT FROM 'search_path=pg_catalog, pg_temp' THEN
    RAISE EXCEPTION '00820 check: % must stay STABLE, SECURITY DEFINER and with search_path pg_catalog, pg_temp', c_fn;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'get_my_wallet_movements') <> 1 THEN
    RAISE EXCEPTION '00820 check: there is more than one get_my_wallet_movements';
  END IF;
  IF has_function_privilege('anon', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00820 check: anon can run %', c_fn;
  END IF;
  IF has_function_privilege('service_role', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00820 check: service_role can run %', c_fn;
  END IF;
  IF NOT has_function_privilege('authenticated', c_fn, 'EXECUTE') THEN
    RAISE EXCEPTION '00820 check: authenticated must run %', c_fn;
  END IF;
  IF has_function_privilege('anon', c_list, 'EXECUTE') OR has_function_privilege('authenticated', c_list, 'EXECUTE') THEN
    RAISE EXCEPTION '00820 check: a client can run %', c_list;
  END IF;
  IF public._wallet_movement_text_shown('admin_adjust:x', 'Fundador') IS NOT TRUE
     OR public._wallet_movement_text_shown('a_new_place:x', 'Fundador') IS NOT FALSE THEN
    RAISE EXCEPTION '00820 check: % must show a note of the team and hide a place it does not know', c_list;
  END IF;
  IF public._wallet_movement_text_shown('admin_adjust:x', 'Reset bono inicial') IS NOT FALSE
     OR public._wallet_movement_text_shown('admin_adjust:x', 'Doble pago (admin_adjust:1)') IS NOT FALSE THEN
    RAISE EXCEPTION '00820 check: % must hide the notes that the team wrote for itself', c_list;
  END IF;
END
$check$;

-- PostgREST reads the new field at once.
NOTIFY pgrst, 'reload schema';
