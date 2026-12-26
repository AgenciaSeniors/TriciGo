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
--     dispute. The list is _wallet_movement_text. A place that is not in it, a new one included, gives
--     NULL: its title and its amount are as always. A function that writes for the person joins the list
--     in its own migration;
--   * among the notes of the team (an adjustment, a gift from the panel), not the ones it wrote for
--     itself. Production has fourteen, from July 2026: thirteen 'Reset bono inicial (…) antes de borrar
--     perfil de conductor' and one with the key of another movement inside. And
--     admin_refund_ride_commission (00211) writes through admin_adjust_wallet 'Refund ride <the whole
--     id>: <its reason>'. They come from the same place as a note for the person, so only here the words
--     count: how a note starts, and a name of the code or a whole id inside. The panel says, next to the
--     field, that the person reads it;
--   * without the two words that name something of the team in a text of the server: '(wallet)' in a
--     mixed payment and '(admin)' in a referral bonus paid by hand;
--   * NULL for a gift from one person to another. Its text is the sender's note, and 00778 already
--     returns it in gift_note, only to the two people of that gift. The reference decides it, not the
--     key: until 00828, send_gift stores the key that its caller sends (00518). A gift that the team
--     sends from the panel (admin_send_gift, 00415) has no gift_note there: its text comes here;
--   * NULL when nothing is stored, and at most 500 characters (the limit of a gift's note, 00635).
-- What 00778 leaves out stays out: names, people's ids, balances, metadata, idempotency keys.
--
-- The return type changes, so the function is dropped and created again in this transaction, from the
-- body that is running: only the one of 00778 is accepted (md5), and only these three places change.
-- The grants are repeated, because a DROP loses them.
--
-- Idempotent. A copy with Windows line ends installs the same bodies, without carriage returns. If a
-- later migration changed the list, running this one again stops: it would put the old list back.
-- ORDER: first the panel that says who reads the note (the merge of TG-122), then this. Read the notes
-- that would show right before (the query is in the pull request).
-- LOCKS: no table. A call to the function does not wait; other DDL on it does, 5 s at most.
-- ROLLBACK: a list that gives NULL hides every text without a DROP. To go back whole: DROP FUNCTION
-- get_my_wallet_movements and 00778 again, in one transaction.

SET LOCAL lock_timeout = '5s';

DO $list$
DECLARE
  c_md5 constant text := '5007ed866d4b5a9bf4d49a3d76b74f91';
  v_md5 text;
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = to_regprocedure('public._wallet_movement_text(text, text)');
  IF v_md5 <> c_md5 THEN
    RAISE EXCEPTION '00820: _wallet_movement_text has an unknown body (md5 %): a later migration changed it', v_md5;
  END IF;
  EXECUTE replace($sql$
CREATE OR REPLACE FUNCTION public._wallet_movement_text(p_key text, p_words text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  -- What the history shows of the text stored with a movement, by where the movement comes from (00820).
  -- NULL for a place that is not in the list. Not here, and why:
  --   * technical: cargo_bonus, account_deletion_zero, stripe_recharge_*, recharge_refund_*, recharge,
  --     tropipay, quota_*, stripe_quota_*, redemption_approve, cancel_fee (it ends in a code) and what
  --     the migrations moved (backfill_8c, tricicoin_*, 00300_*, 00386_*, cargo_bonus_relocate);
  --   * they only say what the title says: fx_reval, gift_reversal, cancel_penalty;
  --   * what one person wrote to another: gift (its note is gift_note) and p2p, from before the gifts.
  SELECT NULLIF(btrim(left(btrim(w.words, o.blanks), 500), o.blanks), '')
    FROM (SELECT split_part(p_key, ':', 1) AS place, chr(32) || chr(9) || chr(10) || chr(13) AS blanks) o
    CROSS JOIN LATERAL (SELECT CASE o.place
      WHEN 'mixed_wallet_debit' THEN replace(p_words, ' (wallet)', '')
      WHEN 'referral_bonus_admin' THEN replace(p_words, ' (admin)', '')
      ELSE p_words END AS words) w
   WHERE o.place = ANY (ARRAY[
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
   -- Not the note that the team wrote for itself: a reset, the refund of a commission
   -- (admin_refund_ride_commission), a name of the code (driver_cash, admin_adjust:…) or a whole id.
   -- chr(160) is the space that does not break.
   AND NOT (o.place IN ('admin_adjust', 'admin_gift') AND (
     translate(p_words, chr(160), ' ') ~* '^[[:space:]]*(reset[[:space:]]+bono|refund[[:space:]]+ride)([^[:alnum:]]|$)'
     OR p_words ~ '[[:alnum:]]_[[:alnum:]]'
     OR p_words ~* '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'
   ))
$function$;
$sql$, chr(13), '');
END
$list$;

DO $patch$
DECLARE
  c_fn      constant text := 'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)';
  c_old_md5 constant text := '1886f2d4635693a74fc372d5a00aa01c';
  c_new_md5 constant text := '5819a7f5a6cd0ad19d155e7e9ad459f6';
  c_edits   constant text[] := ARRAY[
    'has_more boolean)',
    'has_more boolean, description text)',

    'lt.created_by AS creator,',
    'lt.created_by AS creator, lt.idempotency_key AS made_by, lt.description AS words,',

    'g.reversed,
         p.more',
    'g.reversed,
         p.more,
         -- 00820: the stored text, of the movements that write for the person. Never of a gift between two.
         CASE WHEN p.ref IS DISTINCT FROM ''wallet_transfer'' THEN public._wallet_movement_text(p.made_by, p.words) END'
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

REVOKE ALL ON FUNCTION public._wallet_movement_text(text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) IS
  '00778 and 00820 (TG-122): signed nonzero movements of one of the caller''s personal wallets, filtered '
  'and paged by (created_at, id), at most 1000 rows with has_more; or one received gift by transfer id. '
  'Each with its stored text when it writes for the person, by _wallet_movement_text (a gift between two '
  'people, with its note instead). No peer ids, names, balances or metadata.';
COMMENT ON FUNCTION public._wallet_movement_text(text, text) IS
  '00820 (TG-122): what the history shows of the stored text of a movement, by the first part of its idempotency key. '
  'NULL for a place that is not in the list, and for a note that the team wrote for itself.';

DO $check$
DECLARE
  c_fn   constant regprocedure := 'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)'::regprocedure;
  c_list constant regprocedure := 'public._wallet_movement_text(text, text)'::regprocedure;
  v_md5 text;
  v_def boolean;
  v_vol "char";
  v_cfg text;
BEGIN
  SELECT md5(prosrc), prosecdef, provolatile, array_to_string(proconfig, ',')
    INTO v_md5, v_def, v_vol, v_cfg FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM '5819a7f5a6cd0ad19d155e7e9ad459f6' THEN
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
  IF has_function_privilege('anon', c_list, 'EXECUTE') OR has_function_privilege('authenticated', c_list, 'EXECUTE')
     OR has_function_privilege('service_role', c_list, 'EXECUTE') THEN
    RAISE EXCEPTION '00820 check: a client can run %', c_list;
  END IF;
  IF public._wallet_movement_text('admin_adjust:x', 'Fundador') IS DISTINCT FROM 'Fundador'
     OR public._wallet_movement_text('a_new_place:x', 'Fundador') IS NOT NULL THEN
    RAISE EXCEPTION '00820 check: % must show a note of the team and hide a place it does not know', c_list;
  END IF;
  IF public._wallet_movement_text('admin_adjust:x', 'Reset bono inicial') IS NOT NULL
     OR public._wallet_movement_text('admin_adjust:x', 'Doble pago (admin_adjust:1)') IS NOT NULL
     OR public._wallet_movement_text('admin_adjust:x', 'Refund ride 1: queja') IS NOT NULL THEN
    RAISE EXCEPTION '00820 check: % must hide the notes that the team wrote for itself', c_list;
  END IF;
  -- Any other slip of the copy: one place more, or one misspelled.
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_list;
  IF v_md5 IS DISTINCT FROM '5007ed866d4b5a9bf4d49a3d76b74f91' THEN
    RAISE EXCEPTION '00820 check: % has md5 %', c_list, v_md5;
  END IF;
END
$check$;

-- PostgREST reads the new field at once.
NOTIFY pgrst, 'reload schema';
