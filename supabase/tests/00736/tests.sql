-- Checks of the rehearsal of 00736. A check that does not hold inserts a row into rehearsal._t_fail.
SET client_min_messages = warning;

INSERT INTO public.payment_intents (id, user_id, amount_usd, status, intent_type, error_message, metadata) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 20, 'created',    'recharge', NULL, NULL),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 20, 'pending',    'recharge', NULL, NULL),
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 20, 'processing', 'recharge', NULL, NULL),
  ('e0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 20, 'completed',  'recharge', NULL, '{"payer_email": "x@example.com"}'),
  ('e0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 20, 'failed',     'recharge', 'Invalid CVV', NULL),
  ('e0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 20, 'expired',    'recharge', NULL, NULL),
  ('e0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 20, 'refunded',   'recharge', NULL, NULL),
  ('e0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 20, 'completed',  NULL, NULL, NULL),
  ('e0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 20, 'completed',  'ride_payment', NULL, NULL);

-- Time never turns a decline into a result: one of a minute ago and one of a year ago read the same.
INSERT INTO public.payment_intents (id, user_id, status, intent_type, created_at, updated_at) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'failed', 'recharge', now() - interval '2 minutes', now() - interval '1 minute'),
  ('e0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000001', 'failed', 'recharge', now() - interval '1 year', now() - interval '1 year');

-- Payments NETOPIA said had ended: 1 failed and canceled (4), 2 pending, 3 expired, 4 credited anyway,
-- 5 refunded, 6 failed and expired (23).
-- Dynamic, so that without the migration each one is a check that fails and not an error of this file.
DO $t$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('1', 'failed', 4), ('2', 'pending', 23), ('3', 'expired', 23), ('4', 'completed', 23), ('5', 'refunded', 4), ('6', 'failed', 23)) v(n, st, closed) LOOP
    BEGIN
      EXECUTE format('INSERT INTO public.payment_intents (id, user_id, status, intent_type, provider_closed_at, provider_closed_status)
                      VALUES (%L, %L, %L, ''recharge'', now(), %s)',
                     'c0000000-0000-4000-8000-00000000000' || r.n, 'a0000000-0000-4000-8000-000000000001', r.st, r.closed);
    EXCEPTION WHEN undefined_column THEN
      INSERT INTO rehearsal._t_fail VALUES ('T0 a payment can be marked as ended', r.st);
    END;
  END LOOP;
END
$t$;

-- Calls the function as p_role with the session of p_sub, the way PostgREST does.
CREATE FUNCTION rehearsal.result_as(p_role text, p_sub text, p_intent uuid) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_sub, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE 'SELECT public.get_recharge_result($1)' INTO v USING p_intent;
    RESET ROLE;
  EXCEPTION
    WHEN undefined_function THEN v := 'missing';
    WHEN insufficient_privilege THEN v := 'denied';
  END;
  RETURN v;
END
$f$;

-- T1 each status, read without a session (the provider's redirect) and by another person with one.
INSERT INTO rehearsal._t_fail
SELECT format('T1 %s reads %s as %s', c.who, c.n, coalesce(c.want, 'NULL')), 'got ' || coalesce(c.got, 'NULL')
FROM (
  SELECT w.who, t.n, t.want,
         rehearsal.result_as(w.who, w.sub, ('e0000000-0000-4000-8000-00000000000' || t.n)::uuid) AS got
  FROM (VALUES ('1', 'processing'), ('2', 'processing'), ('3', 'processing'), ('4', 'credited'), ('5', 'confirming'),
               ('6', 'unconfirmed'), ('7', 'refunded'), ('8', 'credited'), ('9', NULL),
               ('a', 'confirming'), ('b', 'confirming')) t(n, want),
       (VALUES ('anon', ''), ('authenticated', 'a0000000-0000-4000-8000-000000000002')) w(who, sub)
) c
WHERE c.got IS DISTINCT FROM c.want;

-- T1b the paid notice wins whenever it comes, also a year after the decline.
UPDATE public.payment_intents SET status = 'completed', updated_at = now() WHERE id = 'e0000000-0000-4000-8000-00000000000b';
INSERT INTO rehearsal._t_fail
SELECT 'T1b a late paid notice gives credited', 'got ' || coalesce(g, 'NULL')
FROM rehearsal.result_as('anon', '', 'e0000000-0000-4000-8000-00000000000b') g WHERE g IS DISTINCT FROM 'credited';

-- T1c what NETOPIA said had ended. A credit or a refund that came later still wins.
INSERT INTO rehearsal._t_fail
SELECT format('T1c ended payment %s reads %s', t.n, t.want), 'got ' || coalesce(g.got, 'NULL')
FROM (VALUES ('1', 'canceled'), ('2', 'closed'), ('3', 'closed'), ('4', 'credited'), ('5', 'refunded'), ('6', 'declined')) t(n, want),
     LATERAL (SELECT rehearsal.result_as('anon', '', ('c0000000-0000-4000-8000-00000000000' || t.n)::uuid) AS got) g
WHERE g.got IS DISTINCT FROM t.want;

-- T1d only 4 and 23 count as ended, and the status and its time go together.
DO $t$
DECLARE c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['now(), 12', 'now(), 1', 'now(), 3', 'now(), NULL', 'NULL, 23'] LOOP
    BEGIN
      EXECUTE format('UPDATE public.payment_intents SET (provider_closed_at, provider_closed_status) = (%s)
                      WHERE id = ''e0000000-0000-4000-8000-000000000005''', c);
      INSERT INTO rehearsal._t_fail VALUES ('T1d refused as ended', c);
    EXCEPTION
      WHEN check_violation THEN NULL;
      WHEN undefined_column THEN INSERT INTO rehearsal._t_fail VALUES ('T1d refused as ended', c || ': no column');
    END;
  END LOOP;
END
$t$;

-- T1e both switches exist and start off.
INSERT INTO rehearsal._t_fail
SELECT 'T1e the switch starts off', k FROM unnest(ARRAY['netopia_close_enabled', 'netopia_retry_unprocessed']) k
WHERE (SELECT value FROM public.platform_config WHERE key = k) IS DISTINCT FROM 'false'::jsonb;

-- T2 an id that does not exist says nothing, and so does NULL.
INSERT INTO rehearsal._t_fail
SELECT 'T2 an unknown id gives NULL', g FROM rehearsal.result_as('anon', '', 'f0000000-0000-4000-8000-000000000001') g WHERE g IS NOT NULL;
INSERT INTO rehearsal._t_fail
SELECT 'T2 a NULL id gives NULL', g FROM rehearsal.result_as('anon', '', NULL) g WHERE g IS NOT NULL;

-- T3 control: the row itself stays closed to anon and to another person.
DO $t$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.payment_intents;
  RESET ROLE;
  IF n <> 0 THEN INSERT INTO rehearsal._t_fail VALUES ('T3 anon reads no payment_intents row', n::text); END IF;
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000002', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.payment_intents;
  RESET ROLE;
  IF n <> 0 THEN INSERT INTO rehearsal._t_fail VALUES ('T3 another person reads no payment_intents row', n::text); END IF;
END
$t$;
