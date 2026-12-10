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

-- A decline is not a result for 15 minutes, counted from the decline and not from the creation.
INSERT INTO public.payment_intents (id, user_id, status, intent_type, created_at, updated_at) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000001', 'failed',    'recharge', now() - interval '40 minutes', now() - interval '14 minutes'),
  ('e0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000001', 'failed',    'recharge', now() - interval '40 minutes', now() - interval '16 minutes'),
  ('e0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000001', 'failed',    'recharge', now() - interval '16 minutes', NULL),
  ('e0000000-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-000000000001', 'completed', 'recharge', now() - interval '40 minutes', now() - interval '1 minute');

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
               ('a', 'confirming'), ('b', 'declined'), ('c', 'declined'), ('d', 'credited')) t(n, want),
       (VALUES ('anon', ''), ('authenticated', 'a0000000-0000-4000-8000-000000000002')) w(who, sub)
) c
WHERE c.got IS DISTINCT FROM c.want;

-- T1b the paid notice wins whenever it comes, also after the 15 minutes.
UPDATE public.payment_intents SET status = 'completed', updated_at = now() WHERE id = 'e0000000-0000-4000-8000-00000000000b';
INSERT INTO rehearsal._t_fail
SELECT 'T1b a late paid notice gives credited', 'got ' || coalesce(g, 'NULL')
FROM rehearsal.result_as('anon', '', 'e0000000-0000-4000-8000-00000000000b') g WHERE g IS DISTINCT FROM 'credited';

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
