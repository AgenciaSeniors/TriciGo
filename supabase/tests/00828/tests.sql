-- Checks of the 00828 rehearsal: whose gift a key finds, and that a retry never pays twice. Every
-- call runs as PostgREST would (role authenticated, the caller in request.jwt.claim.sub). A check
-- that does not hold inserts a row into rehearsal._t_fail.
\ir helpers.sql

-- ── Gifts: the key belongs to its sender ─
DO $t$
DECLARE v1 text; v2 text; k constant text := 'gift:3f0b1c52-7d0e-4a52-9a0e-1f7a3c9b2d11';
BEGIN
  PERFORM rehearsal.fresh();
  v1 := rehearsal.gift('ana', 'carla', 500, k);
  PERFORM rehearsal.ok('G1 a gift with a key is stored under its sender', rehearsal.key_of(v1), 'gift:' || rehearsal.uid('ana') || ':' || k);
  PERFORM rehearsal.an_hour_later();
  v2 := rehearsal.gift('ana', 'carla', 500, k);
  PERFORM rehearsal.ok('G2 a retry with the same key is the same gift', v2, v1);
  PERFORM rehearsal.ok('G2 and pays once', rehearsal.balance('ana') || '/' || rehearsal.balance('carla'), '9500/500');
  PERFORM rehearsal.ok('G2 and does not use the daily limit', (SELECT sum(count)::text FROM public.rate_limits), '1');
  v2 := rehearsal.gift('ana', 'beto', 700, k);
  PERFORM rehearsal.ok('G3 the same key with other data is still the gift already made', v2 || rehearsal.balance('ana'), v1 || '9500');
  v2 := rehearsal.gift('ana', 'carla', 500, 'gift:9d3c7a10-52b1-4c1f-8d0c-6f6f0d0b7e22');
  PERFORM rehearsal.ok('G4 another key is another gift', (v2 <> v1)::text || rehearsal.balance('ana'), 'true9000');
END $t$;

DO $t$
DECLARE v1 text; v2 text; k constant text := 'gift:3f0b1c52-7d0e-4a52-9a0e-1f7a3c9b2d11';
BEGIN
  PERFORM rehearsal.fresh();
  v1 := rehearsal.gift('ana', 'carla', 500, k);
  v2 := rehearsal.gift('beto', 'carla', 300, k);
  PERFORM rehearsal.ok('G5 two senders with the same key each make their own gift', rehearsal.sender_of(v2)::text, rehearsal.uid('beto')::text);
  PERFORM rehearsal.ok('G5 and each pays for his', rehearsal.balance('ana') || '/' || rehearsal.balance('beto') || '/' || rehearsal.balance('carla'), '9500/9700/800');
  PERFORM rehearsal.an_hour_later();
  PERFORM rehearsal.ok('G6 and each retry returns his own', rehearsal.gift('ana', 'carla', 500, k) || rehearsal.gift('beto', 'carla', 300, k), v1 || v2);
  -- An empty key is a key, also per sender.
  v1 := rehearsal.gift('ana', 'carla', 1, '');
  v2 := rehearsal.gift('beto', 'carla', 1, '');
  PERFORM rehearsal.ok('G7 the same with an empty key', rehearsal.key_of(v1) || ' ' || rehearsal.key_of(v2),
    'gift:' || rehearsal.uid('ana') || ': gift:' || rehearsal.uid('beto') || ':');
  -- Other functions keep their own keys in the same column and do nothing when theirs exists.
  PERFORM rehearsal.gift('ana', 'carla', 2, 'recharge_refund_d0000000-0000-4000-8000-00000000000b');
  PERFORM rehearsal.ok('G8 a gift never takes the key of another function',
    (SELECT count(*)::text FROM public.ledger_transactions WHERE idempotency_key LIKE 'recharge_refund_%'), '0');
END $t$;

-- ── Gifts made before the migration ─
DO $t$
DECLARE v1 text; v2 text; k constant text := 'gift:5c1d2e3f-0a1b-4c2d-8e3f-4a5b6c7d8e9f';
BEGIN
  PERFORM rehearsal.fresh();
  v1 := rehearsal.old_gift('ana', 'carla', 500, k);
  v2 := rehearsal.gift('ana', 'carla', 500, k);
  PERFORM rehearsal.ok('B1 a retry of a gift stored with the bare key is that gift', v2, v1);
  PERFORM rehearsal.ok('B1 and pays once', rehearsal.balance('ana') || '/' || rehearsal.balance('carla') || '/' ||
    (SELECT count(*) FROM public.ledger_transactions), '9500/500/1');
  PERFORM rehearsal.ok('B1 and does not use the daily limit', (SELECT count(*)::text FROM public.rate_limits), '0');
  v2 := rehearsal.gift('beto', 'carla', 300, k);
  PERFORM rehearsal.ok('B2 for another sender that bare key is nobody''s: he makes his own gift', rehearsal.sender_of(v2)::text, rehearsal.uid('beto')::text);
END $t$;

DO $t$
DECLARE v1 text; v2 text;
BEGIN
  PERFORM rehearsal.fresh();
  -- A reversal, a gift from the platform and a transfer of another kind are not gifts of the sender.
  v1 := rehearsal.old_gift('ana', 'carla', 500, 'k-reversal');
  UPDATE public.wallet_transfers SET reversal_of = id WHERE id::text = v1;
  v2 := rehearsal.gift('ana', 'carla', 40, 'k-reversal');
  PERFORM rehearsal.ok('B3 a reversal is not the gift a retry looks for', (v2 IS DISTINCT FROM v1 AND v2 NOT LIKE 'ERR%')::text, 'true');
  v1 := rehearsal.old_gift('ana', 'carla', 500, 'k-platform');
  UPDATE public.wallet_transfers SET from_user_id = NULL WHERE id::text = v1;
  v2 := rehearsal.gift('ana', 'carla', 41, 'k-platform');
  PERFORM rehearsal.ok('B4 nor is a gift from the platform', (v2 IS DISTINCT FROM v1 AND v2 NOT LIKE 'ERR%')::text, 'true');
  v1 := rehearsal.old_gift('ana', 'carla', 500, 'k-kind');
  UPDATE public.wallet_transfers SET kind = 'p2p' WHERE id::text = v1;
  v2 := rehearsal.gift('ana', 'carla', 42, 'k-kind');
  PERFORM rehearsal.ok('B5 nor a transfer of another kind', (v2 IS DISTINCT FROM v1 AND v2 NOT LIKE 'ERR%')::text, 'true');
END $t$;

-- ── Without a key ─
DO $t$
DECLARE v1 text; v2 text;
BEGIN
  PERFORM rehearsal.fresh();
  v1 := rehearsal.gift('ana', 'carla', 500, NULL);
  PERFORM rehearsal.ok('N1 without a key the stored one is random', (rehearsal.key_of(v1) ~ '^gift:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')::text, 'true');
  v2 := rehearsal.gift('ana', 'carla', 500, NULL);
  PERFORM rehearsal.ok('N2 the same gift within 10 seconds is a repeat', v2 || rehearsal.balance('ana'), v1 || '9500');
  PERFORM rehearsal.an_hour_later();
  v2 := rehearsal.gift('ana', 'carla', 500, NULL);
  PERFORM rehearsal.ok('N3 and later, another gift', (v2 <> v1)::text || rehearsal.balance('ana'), 'true9000');
END $t$;

-- ── An admin on behalf of a sender, and who may not ─
DO $t$
DECLARE v1 text;
BEGIN
  PERFORM rehearsal.fresh();
  v1 := rehearsal.gift('ana', 'carla', 500, 'k-1', 'admin');
  PERFORM rehearsal.ok('A1 the key of a gift made by an admin is the sender''s', rehearsal.key_of(v1), 'gift:' || rehearsal.uid('ana') || ':k-1');
  PERFORM rehearsal.an_hour_later();
  PERFORM rehearsal.ok('A2 the sender retries it and it is the same gift', rehearsal.gift('ana', 'carla', 500, 'k-1'), v1);
  PERFORM rehearsal.ok('A3 nobody else asks for a gift of hers, with her key or not',
    rehearsal.gift('ana', 'carla', 500, 'k-1', 'beto'), 'ERR Forbidden: can only gift from your own wallet');
  PERFORM rehearsal.ok('A3 and nothing moves', rehearsal.balance('ana') || '/' || rehearsal.balance('beto') || '/' || rehearsal.balance('carla'), '9500/10000/500');
END $t$;

-- ── recharge_driver_quota ─
CREATE FUNCTION rehearsal.quota(p_driver text, p_amount int, p_key text, p_as text DEFAULT 'admin') RETURNS text LANGUAGE sql AS $f$
  SELECT rehearsal.as_user(rehearsal.uid(p_as), format('SELECT public.recharge_driver_quota(%L, %s, %L)', rehearsal.uid(p_driver), p_amount, p_key));
$f$;
DO $t$
DECLARE v text;
BEGIN
  PERFORM rehearsal.fresh();
  v := rehearsal.quota('dani', 100, 'r-1');
  PERFORM rehearsal.ok('Q1 a recharge with a key', v, '{"balance": 100, "already_processed": false}');
  PERFORM rehearsal.ok('Q1 is stored under its driver', (SELECT string_agg(idempotency_key, ',') FROM public.ledger_transactions), 'quota_recharge:' || rehearsal.uid('dani') || ':r-1');
  PERFORM rehearsal.ok('Q2 a repeat credits once', rehearsal.quota('dani', 100, 'r-1'), '{"balance": 100, "already_processed": true}');
  PERFORM rehearsal.ok('Q3 the same key for another driver is another recharge', rehearsal.quota('eva', 70, 'r-1'), '{"balance": 70, "already_processed": false}');
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, created_by) VALUES ('r-old', 'quota_recharge', 'posted', rehearsal.uid('dani'));
  PERFORM rehearsal.ok('Q4 a repeat of a recharge stored with the bare key credits nothing', rehearsal.quota('dani', 100, 'r-old'), '{"balance": 100, "already_processed": true}');
  PERFORM rehearsal.ok('Q5 for another driver it is a new one', rehearsal.quota('eva', 5, 'r-old'), '{"balance": 75, "already_processed": false}');
  INSERT INTO public.ledger_transactions (idempotency_key, type, status, created_by) VALUES ('r-gift', 'transfer_out', 'posted', rehearsal.uid('eva'));
  PERFORM rehearsal.ok('Q5 nor is a gift of that driver a recharge', rehearsal.quota('eva', 5, 'r-gift'), '{"balance": 80, "already_processed": false}');
  PERFORM rehearsal.quota('dani', 1, NULL);
  PERFORM rehearsal.ok('Q6 without a key each call is a recharge', rehearsal.quota('dani', 1, NULL), '{"balance": 102, "already_processed": false}');
  PERFORM rehearsal.ok('Q7 admins only', rehearsal.quota('dani', 1, 'r-2', 'dani'), 'ERR Forbidden: recharge_driver_quota is admin/internal only');
END $t$;

-- ── The ledger always squares ─
DO $t$
BEGIN
  PERFORM rehearsal.fresh();
  PERFORM rehearsal.gift('ana', 'carla', 500, 'k'); PERFORM rehearsal.gift('beto', 'carla', 300, 'k'); PERFORM rehearsal.gift('ana', 'dani', 20, NULL);
  PERFORM rehearsal.ok('L1 every gift has two entries that add up to zero',
    (SELECT count(*) || '/' || count(*) FILTER (WHERE n = 2 AND s = 0) FROM
      (SELECT count(e.id) n, sum(e.amount) s FROM public.ledger_transactions t LEFT JOIN public.ledger_entries e ON e.transaction_id = t.id GROUP BY t.id) x), '3/3');
END $t$;
