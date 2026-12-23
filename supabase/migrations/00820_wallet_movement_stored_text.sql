-- 00820_wallet_movement_stored_text.sql
--
-- TG-122: the TriciCoin history shows, with each movement, the text stored with it: the reference
-- of the ride ('Pago de viaje #1a2b3c4d'), the note the team wrote in an adjustment, the code of a
-- bonus. Eduardo decided it on 2026-12-23 knowing that the person reads the note as the team wrote it.
--
-- get_my_wallet_movements (00778) left it out on purpose. It returns one more field, `description`:
--   * the text of a movement of the caller's own personal wallet, the only rows the function has:
--     the owner check, the filters, the pages and the refusals are the ones of 00778;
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

DO $patch$
DECLARE
  c_fn      constant text := 'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)';
  c_old_md5 constant text := '1886f2d4635693a74fc372d5a00aa01c';
  c_new_md5 constant text := 'b21dafd14c56ed1e83228426e86070b8';
  c_edits   constant text[] := ARRAY[
    'has_more boolean)',
    'has_more boolean, description text)',

    'lt.created_by AS creator,',
    'lt.created_by AS creator, lt.description AS words,',

    'g.reversed,
         p.more',
    'g.reversed,
         p.more,
         -- 00820: the stored text. A gift between two people says its note in gift_note, only to them.
         CASE WHEN p.k <> ''gift'' OR p.ref IS DISTINCT FROM ''wallet_transfer'' THEN NULLIF(btrim(left(btrim(p.words, E'' \t\r\n''), 500), E'' \t\r\n''), '''') END'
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

REVOKE ALL ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid) IS
  '00778 and 00820 (TG-122): signed nonzero movements of one of the caller''s personal wallets, filtered '
  'and paged by (created_at, id), at most 1000 rows with has_more; or one received gift by transfer id. '
  'Each with its stored text (a gift between two people, with its note instead). No peer ids, names, balances or metadata.';

DO $check$
DECLARE
  c_fn  constant regprocedure := 'public.get_my_wallet_movements(uuid, text, integer, timestamptz, uuid, uuid)'::regprocedure;
  v_md5 text;
  v_def boolean;
  v_vol "char";
  v_cfg text;
BEGIN
  SELECT md5(prosrc), prosecdef, provolatile, array_to_string(proconfig, ',')
    INTO v_md5, v_def, v_vol, v_cfg FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM 'b21dafd14c56ed1e83228426e86070b8' THEN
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
END
$check$;

-- PostgREST reads the new field at once.
NOTIFY pgrst, 'reload schema';
