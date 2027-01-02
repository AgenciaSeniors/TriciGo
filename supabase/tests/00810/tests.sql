-- Checks of the rehearsal of 00810. A check that does not hold inserts a row into rehearsal._t_fail.
-- run.sh loads rehearsal.ranks (status-ranks.psv) and rehearsal.before (sms_deliveries before the
-- migration) first, and runs the two-session races after this file, with the helpers it creates.
--
-- Without the migration rehearsal.receive runs the steps of the webhook that is deployed today, so
-- `run.sh none` fails with what production does, not only with "the function does not exist".

-- ── Helpers ───────────────────────────────────────────────────────────────────────────
CREATE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;

CREATE FUNCTION rehearsal.rank(p_status text) RETURNS int LANGUAGE sql STABLE AS
$$ SELECT r.rank FROM rehearsal.ranks r WHERE r.status = p_status $$;

-- The row _shared/d7.ts writes when D7 accepts a message.
CREATE FUNCTION rehearsal.send(p_id text, p_phone text, p_ago interval DEFAULT '0') RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.sms_deliveries
    (request_id, recipient, originator, provider, status, sent_at, raw_dlr, created_at, last_event_at)
  VALUES (p_id, p_phone, 'TriciGo', 'd7', 'sent', now() - p_ago,
          '{"initial_send_response": {}, "event_type": "otp"}', now() - p_ago, now() - p_ago)
$$;

-- What D7 posts: the six fields of every receipt in production.
CREATE FUNCTION rehearsal.payload(p_id text, p_status text, p_phone text DEFAULT '+5355500000') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('request_id', p_id, 'msg_id', 'msg-' || p_id, 'recipient', p_phone,
                            'originator', 'TriciGo', 'status', p_status, 'tag', 'None')
$$;

-- process-sms-dlr as deployed on 2026-12-23 (v24): read, decide, upsert. p_read_fails: the read
-- answered an error, which that code does not look at.
CREATE FUNCTION rehearsal.old_webhook(p_id text, p_status text, p_receipt jsonb, p_read_fails boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_existing text;
BEGIN
  IF NOT p_read_fails THEN
    SELECT d.status INTO v_existing FROM public.sms_deliveries d WHERE d.request_id = p_id;
  END IF;
  IF rehearsal.rank(v_existing) > rehearsal.rank(p_status) THEN
    UPDATE public.sms_deliveries d SET last_event_at = now() WHERE d.request_id = p_id;
    RETURN NULL;
  END IF;
  INSERT INTO public.sms_deliveries AS d
    (request_id, recipient, originator, msg_id, tag, provider, status, last_event_at, raw_dlr, delivered_at)
  VALUES (p_id, COALESCE(p_receipt ->> 'recipient', ''), p_receipt ->> 'originator', p_receipt ->> 'msg_id',
          p_receipt ->> 'tag', 'd7', p_status, now(), p_receipt, CASE WHEN p_status = 'delivered' THEN now() END)
  ON CONFLICT (request_id) DO UPDATE SET
    recipient = EXCLUDED.recipient, originator = EXCLUDED.originator, msg_id = EXCLUDED.msg_id, tag = EXCLUDED.tag,
    provider = EXCLUDED.provider, status = EXCLUDED.status, last_event_at = EXCLUDED.last_event_at, raw_dlr = EXCLUDED.raw_dlr,
    -- it only names delivered_at with a delivered receipt
    delivered_at = CASE WHEN EXCLUDED.status = 'delivered' THEN EXCLUDED.delivered_at ELSE d.delivered_at END;
  RETURN NULL;
END;
$$;

-- One receipt, as PostgREST runs it: with the role service_role and the arguments by name.
CREATE FUNCTION rehearsal.receive(p_id text, p_status text, p_receipt jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('role', 'service_role', true);
  IF to_regprocedure('public.apply_d7_sms_receipt(text,text,jsonb)') IS NULL THEN
    v := rehearsal.old_webhook(p_id, p_status, p_receipt);
  ELSE
    EXECUTE 'SELECT public.apply_d7_sms_receipt(p_request_id => $1, p_status => $2, p_receipt => $3)' INTO v USING p_id, p_status, p_receipt;
  END IF;
  PERFORM set_config('role', 'none', true);
  RETURN v;
END;
$$;

CREATE FUNCTION rehearsal.has_function() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT to_regprocedure('public.apply_d7_sms_receipt(text,text,jsonb)') IS NOT NULL $$;

-- ── S. The function and who can call it ───────────────────────────────────────────────
DO $t$
DECLARE
  v_fns  regprocedure[] := ARRAY[to_regprocedure('public._d7_receipt_rank(text)'),
                                 to_regprocedure('public.apply_d7_sms_receipt(text,text,jsonb)')];
  v_role text;
  v_bad  text;
BEGIN
  IF (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
       WHERE a.attrelid = 'public.sms_deliveries'::regclass AND a.attname = 'sent_at') IS DISTINCT FROM 'now()' THEN
    PERFORM rehearsal.fail('S1 sent_at has a default: a writer that does not name it cannot leave it empty');
  END IF;
  IF array_position(v_fns, NULL) IS NOT NULL THEN
    PERFORM rehearsal.fail('S2 apply_d7_sms_receipt and _d7_receipt_rank exist');
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = ANY (v_fns)
              AND (p.prosecdef OR NOT COALESCE(p.proconfig, '{}') @> ARRAY['search_path=public, pg_catalog'])) THEN
    PERFORM rehearsal.fail('S3 both run with the rights of the caller and a fixed search_path');
  END IF;
  SELECT string_agg(p.proname || ' ' || COALESCE(p.proacl::text, 'default'), ', ') INTO v_bad
    FROM pg_proc p WHERE p.oid = ANY (v_fns)
     AND (p.proacl IS NULL OR (SELECT array_agg(DISTINCT x.grantee::regrole::text ORDER BY x.grantee::regrole::text)
                                 FROM aclexplode(p.proacl) x) IS DISTINCT FROM ARRAY['postgres', 'service_role']);
  IF v_bad IS NOT NULL THEN PERFORM rehearsal.fail('S4 only the owner and service_role can execute them', v_bad); END IF;

  SELECT string_agg(r.status || '=' || COALESCE(public._d7_receipt_rank(r.status)::text, 'none'), ', ') INTO v_bad
    FROM rehearsal.ranks r WHERE public._d7_receipt_rank(r.status) IS DISTINCT FROM r.rank;
  IF v_bad IS NOT NULL THEN PERFORM rehearsal.fail('S5 the scale is the one of status-ranks.psv', v_bad); END IF;
  IF public._d7_receipt_rank('blocked') IS NOT NULL OR public._d7_receipt_rank(NULL) IS NOT NULL OR public._d7_receipt_rank('') IS NOT NULL THEN
    PERFORM rehearsal.fail('S5 a status that is not one of ours has no rank');
  END IF;
  SELECT string_agg(COALESCE(r.status, 'only in the CHECK: ' || c.status), ', ') INTO v_bad
    FROM rehearsal.ranks r
    FULL JOIN (SELECT m.s[1] AS status FROM pg_constraint k, LATERAL regexp_matches(pg_get_constraintdef(k.oid), '''([^'']+)''', 'g') AS m(s)
                WHERE k.conrelid = 'public.sms_deliveries'::regclass AND k.conname = 'sms_deliveries_status_check') c ON c.status = r.status
   WHERE r.status IS NULL OR c.status IS NULL;
  IF v_bad IS NOT NULL THEN PERFORM rehearsal.fail('S6 the table accepts exactly the statuses of status-ranks.psv', v_bad); END IF;

  -- S7: called as a client. S8: even with EXECUTE given by mistake, the RLS of the table stops it.
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    BEGIN
      PERFORM set_config('role', v_role, true);
      EXECUTE $q$SELECT public.apply_d7_sms_receipt('s7', 'delivered', '{}')$q$;
      PERFORM set_config('role', 'none', true);
      PERFORM rehearsal.fail('S7 ' || v_role || ' cannot call it');
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    BEGIN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public._d7_receipt_rank(text), public.apply_d7_sms_receipt(text, text, jsonb) TO %I', v_role);
      PERFORM set_config('role', v_role, true);
      EXECUTE $q$SELECT public.apply_d7_sms_receipt('seed-sent', 'delivered', '{}')$q$;
      PERFORM set_config('role', 'none', true);
      PERFORM rehearsal.fail('S8 the RLS stops ' || v_role || ' even with EXECUTE');
      EXECUTE format('REVOKE EXECUTE ON FUNCTION public._d7_receipt_rank(text), public.apply_d7_sms_receipt(text, text, jsonb) FROM %I', v_role);
    EXCEPTION WHEN insufficient_privilege THEN NULL;  -- the subtransaction takes the GRANT back
    END;
  END LOOP;
  IF (SELECT d.status FROM public.sms_deliveries d WHERE d.request_id = 'seed-sent') <> 'sent'
     OR EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.request_id = 's7')
     OR has_function_privilege('authenticated', 'public.apply_d7_sms_receipt(text,text,jsonb)', 'EXECUTE') THEN
    PERFORM rehearsal.fail('S8 nothing was written and the GRANT did not stay');
  END IF;
END
$t$;

-- ── D. Rows that were already wrong ───────────────────────────────────────────────────
DO $t$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(a.request_id || ' ' || a.status, ', ') INTO v_bad
    FROM rehearsal.before b JOIN public.sms_deliveries a USING (request_id)
   WHERE b.request_id IN ('seed-late', 'seed-failed')
     AND to_jsonb(a) IS DISTINCT FROM to_jsonb(b) || '{"status": "delivered"}';
  IF v_bad IS NOT NULL THEN
    PERFORM rehearsal.fail('D1 a delivery that a late receipt replaced is delivered again, with its hour and the rest as it was', v_bad);
  END IF;

  SELECT string_agg(a.request_id || ' sent_at=' || COALESCE(a.sent_at::text, 'empty'), ', ') INTO v_bad
    FROM rehearsal.before b JOIN public.sms_deliveries a USING (request_id)
   WHERE b.request_id = 'seed-first'
     AND to_jsonb(a) IS DISTINCT FROM to_jsonb(b) || jsonb_build_object('sent_at', b.created_at);
  IF v_bad IS NOT NULL THEN
    PERFORM rehearsal.fail('D2 a row that a receipt created gets the hour it was created as sent_at', v_bad);
  END IF;

  SELECT string_agg(request_id, ', ') INTO v_bad
    FROM rehearsal.before b FULL JOIN public.sms_deliveries a USING (request_id)
   WHERE request_id NOT IN ('seed-late', 'seed-failed', 'seed-first') AND to_jsonb(a) IS DISTINCT FROM to_jsonb(b);
  IF v_bad IS NOT NULL THEN PERFORM rehearsal.fail('D3 the other rows are untouched', v_bad); END IF;
END
$t$;

-- ── R. Receipts, one session ──────────────────────────────────────────────────────────
-- R1: the 144 pairs (what the row says, what comes), each on a row our send wrote 10 minutes ago.
-- The receipt writes the phone in another form and names another sender: the row keeps ours.
DO $t$
DECLARE
  r record;
  b public.sms_deliveries;
  a public.sms_deliveries;
  v jsonb;
  v_receipt jsonb;
  v_rows    text[] := '{}';
  v_answers text[] := '{}';
BEGIN
  FOR r IN SELECT x.status AS stored, y.status AS came, y.rank > x.rank AS moves FROM rehearsal.ranks x CROSS JOIN rehearsal.ranks y LOOP
    INSERT INTO public.sms_deliveries (request_id, recipient, originator, provider, status, sent_at, created_at, last_event_at, delivered_at, raw_dlr)
    VALUES ('r1-' || r.stored || '-' || r.came, '+5355510001', 'TriciGo', 'd7', r.stored, now() - interval '10 min', now() - interval '10 min',
            now() - interval '9 min', CASE WHEN r.stored = 'delivered' THEN now() - interval '9 min' END, '{"event_type": "otp"}')
    RETURNING * INTO b;
    v_receipt := rehearsal.payload(b.request_id, r.came, '5355510001') || '{"originator": "OTHER"}';
    v := rehearsal.receive(b.request_id, r.came, v_receipt);
    SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = b.request_id;

    IF to_jsonb(a) IS DISTINCT FROM to_jsonb(b) || jsonb_build_object(
         'status',        CASE WHEN r.moves THEN r.came ELSE r.stored END,
         'delivered_at',  CASE WHEN r.moves AND r.came = 'delivered' THEN now() ELSE b.delivered_at END,
         'last_event_at', now(),
         'raw_dlr',       CASE WHEN r.moves THEN v_receipt ELSE b.raw_dlr END,
         'msg_id', v_receipt ->> 'msg_id', 'tag', 'None') THEN
      v_rows := v_rows || (r.stored || ' <- ' || r.came || ' left ' || a.status
                || CASE WHEN a.delivered_at IS DISTINCT FROM b.delivered_at AND NOT (r.moves AND r.came = 'delivered') THEN ' and moved the hour' ELSE '' END);
    END IF;
    IF v IS DISTINCT FROM jsonb_build_object('changed', r.moves, 'outcome', CASE WHEN r.moves THEN 'advanced' ELSE 'kept' END,
                                             'status', CASE WHEN r.moves THEN r.came ELSE r.stored END) THEN
      v_answers := v_answers || (r.stored || ' <- ' || r.came || ': ' || COALESCE(v::text, 'nothing'));
    END IF;
  END LOOP;
  IF cardinality(v_rows) > 0 THEN
    PERFORM rehearsal.fail('R1 the row after each of the 144 pairs', cardinality(v_rows) || ' differ, such as ' || array_to_string(
      (SELECT array_agg(x) FROM (SELECT x FROM unnest(v_rows) x ORDER BY x !~ '^(delivered|un_delivered) ', x COLLATE "C" LIMIT 3) q), '; '));
  END IF;
  IF cardinality(v_answers) > 0 THEN
    PERFORM rehearsal.fail('R1 the answer to each of the 144 pairs', cardinality(v_answers) || ' differ, such as ' || v_answers[1]);
  END IF;
END
$t$;

-- R2: no row yet, each of the 12 statuses. R3: then the insert of our send arrives, as d7.ts does it.
DO $t$
DECLARE
  r record;
  a public.sms_deliveries;
  v jsonb;
  v_receipt jsonb;
  v_rows text[] := '{}';
  v_sends text[] := '{}';
BEGIN
  FOR r IN SELECT x.status FROM rehearsal.ranks x LOOP
    v_receipt := rehearsal.payload('r2-' || r.status, r.status, '+5355510002');
    v := rehearsal.receive('r2-' || r.status, r.status, v_receipt);
    SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = 'r2-' || r.status;
    IF (a.status, a.provider, a.recipient, a.originator, a.msg_id, a.tag, a.raw_dlr) IS DISTINCT FROM
         (r.status, 'd7', '+5355510002', 'TriciGo', v_receipt ->> 'msg_id', 'None', v_receipt)
       OR (a.sent_at, a.created_at, a.last_event_at) IS DISTINCT FROM (now(), now(), now())
       OR a.delivered_at IS DISTINCT FROM (CASE WHEN r.status = 'delivered' THEN now() END) THEN
      v_rows := v_rows || (r.status || CASE WHEN a.sent_at IS NULL THEN ' without sent_at' ELSE '' END);
    ELSIF v IS DISTINCT FROM jsonb_build_object('changed', true, 'outcome', 'created', 'status', r.status) THEN
      v_rows := v_rows || (r.status || ': ' || COALESCE(v::text, 'no answer'));
    END IF;

    BEGIN
      INSERT INTO public.sms_deliveries (request_id, recipient, originator, provider, status, sent_at, raw_dlr)
      VALUES ('r2-' || r.status, '+5355510002', 'TriciGo', 'd7', 'sent', now(), '{"event_type": "otp"}');
      v_sends := v_sends || (r.status || ' was duplicated');
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    IF to_jsonb(a) IS DISTINCT FROM (SELECT to_jsonb(d) FROM public.sms_deliveries d WHERE d.request_id = 'r2-' || r.status) THEN
      v_sends := v_sends || (r.status || ' changed');
    END IF;
  END LOOP;
  IF cardinality(v_rows) > 0 THEN
    PERFORM rehearsal.fail('R2 a receipt that comes before the send is recorded makes a complete row', array_to_string(v_rows, ', '));
  END IF;
  IF cardinality(v_sends) > 0 THEN
    PERFORM rehearsal.fail('R3 the late record of the send does not change what the receipt left', array_to_string(v_sends, ', '));
  END IF;
END
$t$;

-- R4: every sequence of one to three receipts of {sent, un_delivered, delivered}, repeats included,
-- each receipt in its own transaction, on a row of our send and with no row.
CREATE TABLE rehearsal.played (id text, step int, status text, at timestamptz, answer jsonb);
CREATE PROCEDURE rehearsal.play(p_id text, p_statuses text[], p_send boolean) LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v jsonb;
  i int := 0;
BEGIN
  IF p_send THEN PERFORM rehearsal.send(p_id, '+5355500000'); COMMIT; END IF;
  FOREACH v_status IN ARRAY p_statuses LOOP
    i := i + 1;
    v := rehearsal.receive(p_id, v_status, rehearsal.payload(p_id, v_status));
    INSERT INTO rehearsal.played VALUES (p_id, i, v_status, now(), v);
    COMMIT;
  END LOOP;
END;
$$;
DO $t$
DECLARE
  v_all text[] := ARRAY['sent', 'un_delivered', 'delivered'];
  a text; b text; c text; v_seq text[]; v_send boolean;
BEGIN
  FOREACH v_send IN ARRAY ARRAY[true, false] LOOP
    FOREACH a IN ARRAY v_all LOOP
      FOREACH b IN ARRAY v_all || ''::text LOOP
        FOREACH c IN ARRAY v_all || ''::text LOOP
          CONTINUE WHEN b = '' AND c <> '';
          v_seq := array_remove(ARRAY[a, b, c], '');
          CALL rehearsal.play('r4-' || array_to_string(v_seq, '-') || CASE WHEN v_send THEN '' ELSE '-nosend' END, v_seq, v_send);
        END LOOP;
      END LOOP;
    END LOOP;
  END LOOP;
END
$t$;
DO $t$
DECLARE v_bad text; v_n int; v_total int;
BEGIN
  WITH want AS (
    SELECT p.id, (array_agg(p.status ORDER BY rehearsal.rank(p.status) DESC, p.step))[1] AS status,
           min(p.at) FILTER (WHERE p.status = 'delivered') AS delivered_at, max(p.at) AS last_event_at
      FROM rehearsal.played p GROUP BY p.id)
  SELECT count(*), count(*) FILTER (WHERE bad), (array_agg(id || ' left ' || got ORDER BY length(id), id COLLATE "C") FILTER (WHERE bad))[1]
    INTO v_total, v_n, v_bad
    FROM (SELECT w.id, d.status || CASE WHEN d.delivered_at IS DISTINCT FROM w.delivered_at THEN ' with another hour of delivery' ELSE '' END AS got,
                 (d.status, d.delivered_at, d.last_event_at, d.sent_at IS NOT NULL)
                   IS DISTINCT FROM (w.status, w.delivered_at, w.last_event_at, true) AS bad
            FROM want w JOIN public.sms_deliveries d ON d.request_id = w.id) q;
  IF v_total <> 78 THEN PERFORM rehearsal.fail('R4 all 78 sequences ran', v_total::text); END IF;
  IF v_n > 0 THEN
    PERFORM rehearsal.fail('R4 any order ends in the furthest state, with the hour of the first delivery', v_n || ' of 78 do not, such as ' || v_bad);
  END IF;

  -- changed: true only for the receipt that made the row or moved it up.
  SELECT count(*), min(id || ' step ' || step) INTO v_n, v_bad
    FROM (SELECT p.*, max(rehearsal.rank(p.status)) OVER (PARTITION BY p.id ORDER BY p.step ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS seen
            FROM rehearsal.played p) q
   WHERE (q.answer ->> 'changed')::boolean IS DISTINCT FROM
         (rehearsal.rank(q.status) > COALESCE(q.seen, CASE WHEN q.id LIKE '%-nosend' THEN -1 ELSE 1 END)
          AND (q.id LIKE '%-nosend' OR rehearsal.rank(q.status) > 1));
  IF v_n > 0 THEN PERFORM rehearsal.fail('R5 the answer says whether the receipt changed anything', v_n || ' wrong, such as ' || v_bad); END IF;
END
$t$;

DO $t$
DECLARE
  v jsonb;
  b public.sms_deliveries;
  a public.sms_deliveries;
  v_id text;
BEGIN
  -- R6: nothing is stored with a status the table does not know or without an id. On a row that is
  -- already there it has to be refused too, never kept quietly: the webhook then stores a failure.
  PERFORM rehearsal.send('r6-row', '+5355510006');
  FOREACH v_id IN ARRAY ARRAY['r6:blocked', 'r6:Delivered', 'r6:', 'r6-row:blocked'] LOOP
    BEGIN
      v := rehearsal.receive(split_part(v_id, ':', 1), split_part(v_id, ':', 2), '{}');
      PERFORM rehearsal.fail('R6 a status the table does not know is refused', v_id || ' ' || COALESCE(v::text, 'stored'));
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  BEGIN
    v := rehearsal.receive('', 'sent', '{}');
    PERFORM rehearsal.fail('R6 a receipt without id is refused');
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.request_id IN ('r6', '')) THEN PERFORM rehearsal.fail('R6 and nothing is stored'); END IF;
  DELETE FROM public.sms_deliveries d WHERE d.request_id IN ('r6', '');

  -- R7: a message of Digits. This webhook speaks for D7 only.
  SELECT * INTO b FROM public.sms_deliveries d WHERE d.request_id = 'seed-digits';
  v := rehearsal.receive('seed-digits', 'delivered', rehearsal.payload('seed-digits', 'delivered'));
  SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = 'seed-digits';
  IF to_jsonb(a) IS DISTINCT FROM to_jsonb(b) THEN PERFORM rehearsal.fail('R7 a D7 receipt does not touch a row of Digits', a.provider || ' ' || a.status); END IF;
  IF v IS DISTINCT FROM '{"changed": false, "outcome": "other_provider", "status": "sent"}'::jsonb THEN
    PERFORM rehearsal.fail('R7 and the answer says so', COALESCE(v::text, 'nothing'));
  END IF;

  -- R8: a receipt without phone or ids does not erase the ones the row has.
  PERFORM rehearsal.send('r8', '+5355510008');
  UPDATE public.sms_deliveries d SET msg_id = 'm-8', tag = 't-8' WHERE d.request_id = 'r8';
  v := rehearsal.receive('r8', 'delivered', '{"request_id": "r8", "status": "delivered"}');
  SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = 'r8';
  IF (a.status, a.recipient, a.originator, a.msg_id, a.tag) IS DISTINCT FROM ('delivered', '+5355510008', 'TriciGo', 'm-8', 't-8') THEN
    PERFORM rehearsal.fail('R8 a receipt without phone or ids keeps the ones of the row', format('phone "%s", msg_id "%s"', a.recipient, a.msg_id));
  END IF;
  -- Nor does one that brings others change them, when the row moves and when it does not.
  PERFORM rehearsal.send('r8-other', '+5355510008');
  UPDATE public.sms_deliveries d SET msg_id = 'm-8', tag = 't-8' WHERE d.request_id = 'r8-other';
  FOREACH v_id IN ARRAY ARRAY['delivered', 'sent'] LOOP
    v := rehearsal.receive('r8-other', v_id, rehearsal.payload('r8-other', v_id, '+5355510099') || '{"originator": "OTHER"}');
    SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = 'r8-other';
    IF (a.recipient, a.originator, a.msg_id, a.tag) IS DISTINCT FROM ('+5355510008', 'TriciGo', 'm-8', 't-8') THEN
      PERFORM rehearsal.fail('R8 a receipt with another phone or ids keeps the ones of the row', v_id || ': ' || a.recipient || ' ' || a.msg_id);
    END IF;
  END LOOP;
  -- The other way round, a receipt fills what the row does not have, also when it is a late one.
  FOREACH v_id IN ARRAY ARRAY['r8-fill:queued:delivered', 'r8-fill-late:delivered:sent'] LOOP
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at)
    VALUES (split_part(v_id, ':', 1), '', 'd7', split_part(v_id, ':', 2), now());
    v := rehearsal.receive(split_part(v_id, ':', 1), split_part(v_id, ':', 3), rehearsal.payload(split_part(v_id, ':', 1), split_part(v_id, ':', 3), '+5355510088'));
    SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = split_part(v_id, ':', 1);
    IF (a.recipient, a.originator, a.msg_id, a.tag) IS DISTINCT FROM ('+5355510088', 'TriciGo', 'msg-' || split_part(v_id, ':', 1), 'None') THEN
      PERFORM rehearsal.fail('R8 a receipt fills what the row does not have', v_id || ': ' || to_jsonb(a)::text);
    END IF;
  END LOOP;
  -- And a receipt that is not an object is still a receipt.
  FOREACH v_id IN ARRAY ARRAY['null', '"text"', '[1]', '7'] LOOP
    v := rehearsal.receive('r8-' || v_id, 'delivered', v_id::jsonb);
    IF NOT EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.request_id = 'r8-' || v_id AND d.status = 'delivered' AND d.recipient = '') THEN
      PERFORM rehearsal.fail('R8 a payload that is not an object', v_id);
    END IF;
  END LOOP;
  v := rehearsal.receive('r8-nothing', 'sent', NULL);
  IF NOT EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.request_id = 'r8-nothing' AND d.status = 'sent') THEN
    PERFORM rehearsal.fail('R8 a receipt with no payload');
  END IF;

  -- R9: last_event_at never goes back, whatever clock wrote it.
  PERFORM rehearsal.send('r9', '+5355510009');
  UPDATE public.sms_deliveries d SET last_event_at = now() + interval '1 minute' WHERE d.request_id = 'r9';
  v := rehearsal.receive('r9', 'sent', rehearsal.payload('r9', 'sent'));
  v := rehearsal.receive('r9', 'delivered', rehearsal.payload('r9', 'delivered'));
  IF (SELECT d.last_event_at FROM public.sms_deliveries d WHERE d.request_id = 'r9') <> now() + interval '1 minute' THEN
    PERFORM rehearsal.fail('R9 last_event_at never goes back');
  END IF;

  -- R10: a delivery another status replaced (the webhook of today, until it is replaced): the
  -- next delivered receipt brings the state back and keeps the first hour.
  PERFORM rehearsal.send('r10', '+5355510010', '1 hour');
  UPDATE public.sms_deliveries d SET delivered_at = now() - interval '50 minutes' WHERE d.request_id = 'r10';
  v := rehearsal.receive('r10', 'delivered', rehearsal.payload('r10', 'delivered'));
  SELECT * INTO a FROM public.sms_deliveries d WHERE d.request_id = 'r10';
  IF (a.status, a.delivered_at) IS DISTINCT FROM ('delivered', now() - interval '50 minutes') THEN
    PERFORM rehearsal.fail('R10 the first hour of delivery stays even when the row had lost its state', a.status || ' ' || a.delivered_at);
  END IF;

  -- R12: a later migration may add a status to the CHECK and forget the scale. Such a row must not
  -- be out of reach of the receipts for ever: any of them but the three that say nothing goes over it.
  IF rehearsal.has_function() THEN
    BEGIN
      ALTER TABLE public.sms_deliveries DROP CONSTRAINT sms_deliveries_status_check;
      INSERT INTO public.sms_deliveries (request_id, recipient, status) SELECT 'r12-' || r.status, '', 'on_hold' FROM rehearsal.ranks r;
      SELECT jsonb_object_agg(r.status, rehearsal.receive('r12-' || r.status, r.status, '{}') ->> 'outcome') INTO v FROM rehearsal.ranks r;
      RAISE EXCEPTION USING ERRCODE = 'P0R12'; -- the CHECK comes back; v keeps the answers
    EXCEPTION WHEN SQLSTATE 'P0R12' THEN
      IF v IS DISTINCT FROM (SELECT jsonb_object_agg(r.status, CASE WHEN r.rank > 0 THEN 'advanced' ELSE 'kept' END) FROM rehearsal.ranks r) THEN
        PERFORM rehearsal.fail('R12 a receipt is stored over a status that is not on the scale', v::text);
      END IF;
    END;
  END IF;

  -- R11: the database fails at each step. The caller gets the error, the row stays as it was, and
  -- the same receipt sent again by D7 is applied. Without the function, the failure that production
  -- had: the read answers an error and a late 'sent' is stored over the delivery.
  PERFORM rehearsal.send('r11', '+5355510011');
  v := rehearsal.receive('r11', 'delivered', rehearsal.payload('r11', 'delivered'));
  SELECT * INTO b FROM public.sms_deliveries d WHERE d.request_id = 'r11';
  IF NOT rehearsal.has_function() THEN
    PERFORM rehearsal.old_webhook('r11', 'sent', rehearsal.payload('r11', 'sent'), true);
    IF (SELECT d.status FROM public.sms_deliveries d WHERE d.request_id = 'r11') <> 'delivered' THEN
      PERFORM rehearsal.fail('R11 a failed read does not turn a delivery into sent', 'got sent');
    END IF;
  ELSE
    CREATE FUNCTION rehearsal.boom() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION USING ERRCODE = ''57P01'', MESSAGE = ''the database is going down''; END';
    -- the write of a late receipt, the write of one that moves the row, and the insert of a new row
    CREATE TRIGGER boom BEFORE INSERT OR UPDATE ON public.sms_deliveries FOR EACH ROW EXECUTE FUNCTION rehearsal.boom();
    FOREACH v_id IN ARRAY ARRAY['r11:sent', 'seed-sent:delivered', 'r11-new:delivered'] LOOP
      BEGIN
        v := rehearsal.receive(split_part(v_id, ':', 1), split_part(v_id, ':', 2), rehearsal.payload(split_part(v_id, ':', 1), split_part(v_id, ':', 2)));
        PERFORM rehearsal.fail('R11 a failed write reaches the caller', v_id || ': ' || v::text);
      EXCEPTION WHEN admin_shutdown THEN NULL;
      END;
    END LOOP;
    DROP TRIGGER boom ON public.sms_deliveries;
    IF to_jsonb(b) IS DISTINCT FROM (SELECT to_jsonb(d) FROM public.sms_deliveries d WHERE d.request_id = 'r11')
       OR (SELECT d.status FROM public.sms_deliveries d WHERE d.request_id = 'seed-sent') <> 'sent'
       OR EXISTS (SELECT 1 FROM public.sms_deliveries d WHERE d.request_id = 'r11-new') THEN
      PERFORM rehearsal.fail('R11 and nothing is left half written');
    END IF;
    IF rehearsal.receive('r11', 'sent', rehearsal.payload('r11', 'sent')) ->> 'status' <> 'delivered'
       OR rehearsal.receive('seed-sent', 'delivered', rehearsal.payload('seed-sent', 'delivered')) ->> 'outcome' <> 'advanced'
       OR rehearsal.receive('r11-new', 'delivered', rehearsal.payload('r11-new', 'delivered')) ->> 'outcome' <> 'created' THEN
      PERFORM rehearsal.fail('R11 the same receipt sent again is applied');
    END IF;
  END IF;
END
$t$;

-- ── W. The watchdogs read the same from the rows the function writes ──────────────────
-- Each scenario is written twice, with the steps of the old webhook and with the function, inside
-- one transaction (one now()), and every watchdog has to answer exactly the same. Where the old
-- way stored something wrong, the check says what the watchdogs have to see.
CREATE TABLE rehearsal.scenario (name text, id text, phone text, ago interval, receipts text[], recorded boolean DEFAULT true);
INSERT INTO rehearsal.scenario (name, id, phone, ago, receipts)
SELECT s.name, s.name || '-' || g, '+53555' || lpad(((g - 1) % s.phones)::text, 5, '0'), s.newest + (s.n - g) * interval '1 minute', s.receipts
  FROM (VALUES
    ('healthy',      8, 8, interval '5 minutes',  ARRAY['sent', 'delivered']),
    ('late sent',    6, 6, interval '6 minutes',  ARRAY['sent', 'delivered', 'sent']),
    ('one phone',    5, 1, interval '5 minutes',  ARRAY['sent', 'un_delivered']),
    ('outage',      17, 6, interval '5 minutes',  ARRAY['sent', 'un_delivered']),
    ('no receipt',   4, 4, interval '40 minutes', ARRAY[]::text[]),
    ('only sent',    3, 3, interval '45 minutes', ARRAY['sent']),
    ('no credit',    6, 6, interval '5 minutes',  ARRAY['sent', 'insufficient_credit']),
    ('yesterday',    9, 5, interval '30 hours',   ARRAY['sent', 'un_delivered'])
  ) AS s(name, n, phones, newest, receipts), LATERAL generate_series(1, s.n) g;
-- An outage has deliveries before it, and a recovery one after it.
INSERT INTO rehearsal.scenario (name, id, phone, ago, receipts) VALUES
  ('outage', 'outage-before-1', '+5355590001', '2 hours', ARRAY['sent', 'delivered']),
  ('outage', 'outage-before-2', '+5355590002', '3 hours', ARRAY['sent', 'delivered']);
INSERT INTO rehearsal.scenario SELECT 'recovered', replace(id, 'outage', 'recovered'), phone, ago, receipts, true FROM rehearsal.scenario WHERE name = 'outage';
INSERT INTO rehearsal.scenario (name, id, phone, ago, receipts) VALUES ('recovered', 'recovered-last', '+5355590003', '1 minute', ARRAY['sent', 'delivered']);
-- An outage after a message whose receipt came before our send was recorded.
INSERT INTO rehearsal.scenario SELECT 'receipt first', replace(id, 'outage', 'first'), phone, ago, receipts, true FROM rehearsal.scenario WHERE name = 'outage';
-- Two different failures of the same message (W6).
INSERT INTO rehearsal.scenario SELECT 'two failures', replace(id, 'outage', 'two'), phone, ago, CASE WHEN receipts[2] = 'delivered' THEN receipts ELSE receipts || 'insufficient_credit'::text END, true
  FROM rehearsal.scenario WHERE name = 'outage';
INSERT INTO rehearsal.scenario SELECT 'other way round', replace(id, 'two', 'turned'), phone, ago, CASE WHEN receipts[2] = 'delivered' THEN receipts ELSE ARRAY['sent', 'insufficient_credit', 'un_delivered'] END, true
  FROM rehearsal.scenario WHERE name = 'two failures';
INSERT INTO rehearsal.scenario VALUES ('receipt first', 'first-unrecorded', '+5355590004', '4 hours', ARRAY['sent', 'delivered'], false);

CREATE FUNCTION rehearsal.load(p_name text, p_way text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
  v_status text;
BEGIN
  TRUNCATE public.sms_deliveries, public.rate_limits, public.otp_codes, public.cron_http_calls, net.http_request_queue, net._http_response;
  DELETE FROM public.platform_config c
   WHERE c.key IN ('sms_delivery_status', 'sms_delivery_at', 'sms_delivery_detail', 'sms_health_status', 'sms_health_at', 'sms_health_detail',
                   'sms_login_status', 'sms_login_at', 'sms_login_since_at', 'sms_login_detail', 'sms_login_alerted_status', 'sms_login_alerted_at',
                   'sms_credit_alerted_at', 'sms_credit_detail');
  FOR r IN SELECT * FROM rehearsal.scenario s WHERE s.name = p_name ORDER BY s.ago DESC, s.id COLLATE "C" LOOP
    IF r.recorded THEN PERFORM rehearsal.send(r.id, r.phone, r.ago); END IF;
    FOREACH v_status IN ARRAY r.receipts LOOP
      IF p_way = 'old' THEN PERFORM rehearsal.old_webhook(r.id, v_status, rehearsal.payload(r.id, v_status, r.phone));
      ELSE PERFORM rehearsal.receive(r.id, v_status, rehearsal.payload(r.id, v_status, r.phone)); END IF;
    END LOOP;
    -- The row a receipt created 4 hours ago. The old webhook did not name sent_at, and the table of
    -- production had no default.
    IF NOT r.recorded THEN
      UPDATE public.sms_deliveries d
         SET created_at = now() - r.ago, delivered_at = now() - r.ago, last_event_at = now() - r.ago,
             sent_at = CASE WHEN p_way = 'old' OR d.sent_at IS NULL THEN NULL ELSE now() - r.ago END
       WHERE d.request_id = r.id;
    END IF;
  END LOOP;
END;
$$;

-- Everything a run of each watchdog leaves: its answer, its state and its emails.
CREATE FUNCTION rehearsal.watch() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  -- the last five requests for a code went out, and five phones have been waiting for theirs
  INSERT INTO public.rate_limits (key, window_start, count)
  SELECT 'send-sms-otp:phone:+5355570' || lpad(g::text, 3, '0'), now() - interval '30 minutes', 1 FROM generate_series(1, 5) g;
  v := jsonb_build_object(
    'rate', public.check_sms_delivery_rate(),
    'health', public.check_sms_delivery_health(),
    'login', public.check_sms_login_flow(),
    'due', public.sms_credit_alert_due(),
    'credit', public.alert_sms_insufficient_credit('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', 0.02));
  RETURN v || jsonb_build_object(
    'state', (SELECT jsonb_object_agg(c.key, c.value) FROM public.platform_config c WHERE c.key ~ '^sms_(delivery|health|login|credit)_'),
    'emails', (SELECT jsonb_agg(q.body ORDER BY q.body ->> 'subject' COLLATE "C", q.body ->> 'recipient_email' COLLATE "C") FROM net.http_request_queue q));
END;
$$;

DO $t$
DECLARE
  r record;
  v_old jsonb;
  v_new jsonb;
  v_got text;
BEGIN
  -- W0: the migration replaced none of them.
  SELECT string_agg(t.fn, ', ') INTO v_got FROM (VALUES
    ('public.check_sms_delivery_health()',                 'bf6f70fa0eccf6204f901585a6231ff3'),
    ('public.check_sms_delivery_rate()',                   'b4a1e7798ef2ad6b78c2722591b2137a'),
    ('public.check_sms_login_flow()',                      '9c4f124253be31679508106a9b83ff3c'),
    ('public.alert_sms_insufficient_credit(text,numeric)', 'ff4d0ef846e4d798e1cca57a1cbfc1ce')) AS t(fn, prod)
   WHERE (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid = t.fn::regprocedure) <> t.prod;
  IF v_got IS NOT NULL THEN PERFORM rehearsal.fail('W0 the watchdogs keep the bodies of production', v_got); END IF;

  -- W1: the same answers, state and emails, and the ones each scenario has to give.
  FOR r IN SELECT * FROM (VALUES
      ('healthy',    'ok 0 0 0'),       -- check_sms_delivery_rate: status, streak, phones, sent without a receipt > 30 min
      ('late sent',  'ok 0 0 0'),
      ('one phone',  'ok 5 1 0'),       -- one phone switched off is not an outage
      ('outage',     'down 17 6 0'),
      ('recovered',  'ok 0 0 0'),
      ('no receipt', 'unknown 0 0 4'),
      ('only sent',  'unknown 0 0 3'),
      ('no credit',  'unknown 0 0 0'),
      ('yesterday',  'unknown 9 5 0')) AS t(name, want) LOOP
    PERFORM rehearsal.load(r.name, 'old');
    v_old := rehearsal.watch();
    PERFORM rehearsal.load(r.name, 'new');
    v_new := rehearsal.watch();
    v_got := (v_new #>> '{rate,status}') || ' ' || (v_new #>> '{rate,racha}') || ' ' || (v_new #>> '{rate,destinatarios}') || ' ' || (v_new #>> '{rate,sin_acuse_30min}');
    IF v_got IS DISTINCT FROM r.want THEN PERFORM rehearsal.fail('W1 ' || r.name || ': what check_sms_delivery_rate says', 'expected ' || r.want || ', got ' || COALESCE(v_got, 'nothing')); END IF;
    IF v_old IS DISTINCT FROM v_new THEN
      PERFORM rehearsal.fail('W2 ' || r.name || ': the watchdogs answer the same as with the old rows',
        (SELECT string_agg(k, ', ') FROM jsonb_object_keys(v_new) k WHERE v_old -> k IS DISTINCT FROM v_new -> k));
    END IF;
    IF jsonb_array_length(v_new -> 'emails') < 4 THEN PERFORM rehearsal.fail('W2 ' || r.name || ': the login and credit alerts went out', v_new ->> 'emails'); END IF;
  END LOOP;

  -- W3: the emails carry the receipts: the breakdown of check_sms_login_flow and the count of the
  -- credit alert (the ones of the last hour plus the one that calls).
  PERFORM rehearsal.load('no credit', 'new');
  v_new := rehearsal.watch();
  IF v_new #>> '{login,status}' <> 'failing' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_new -> 'emails') e WHERE e ->> 'template' LIKE '%insufficient_credit: 6%') THEN
    PERFORM rehearsal.fail('W3 check_sms_login_flow counts the receipts by status', v_new ->> 'login');
  END IF;
  IF (v_new #>> '{credit,alerted}')::boolean IS NOT TRUE OR (v_new ->> 'due')::boolean IS NOT TRUE
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_new -> 'emails') e WHERE e ->> 'template' LIKE '%Acuses sin saldo en la última hora%>7<%') THEN
    PERFORM rehearsal.fail('W3 the credit alert goes out and counts the receipts of the last hour', v_new ->> 'credit');
  END IF;
  -- and its rules are the same: one per cooldown, nothing with balance, nothing without a reading.
  IF public.alert_sms_insufficient_credit(NULL, 0.02) ->> 'reason' IS DISTINCT FROM 'cooldown' OR public.sms_credit_alert_due()
     OR public.alert_sms_insufficient_credit(NULL, 0.51) ->> 'reason' IS DISTINCT FROM 'balance_ok'
     OR public.alert_sms_insufficient_credit(NULL, NULL) ->> 'reason' IS DISTINCT FROM 'balance_unknown' THEN
    PERFORM rehearsal.fail('W3 the rules of the credit alert');
  END IF;

  -- W4: an outage after a receipt that came first. The old row had no sent_at, sorted first in
  -- every run and hid the 17 failures: that is how production was from 2026-11-26.
  PERFORM rehearsal.load('receipt first', 'old');
  v_old := public.check_sms_delivery_rate();
  PERFORM rehearsal.load('receipt first', 'new');
  v_new := public.check_sms_delivery_rate();
  IF (v_old ->> 'status', v_old ->> 'racha') IS DISTINCT FROM ('ok', '0') THEN
    PERFORM rehearsal.fail('W4 control: the old row blinds check_sms_delivery_rate', v_old::text);
  END IF;
  IF (v_new ->> 'status', v_new ->> 'racha') IS DISTINCT FROM ('down', '17') THEN
    PERFORM rehearsal.fail('W4 an outage is seen after a receipt that came before its send', 'got ' || (v_new ->> 'status') || ', streak ' || (v_new ->> 'racha'));
  END IF;

  -- W5: the delivery that ends an outage, and then its late 'sent' with a failed read (2026-09-07).
  PERFORM rehearsal.load('recovered', 'new');
  IF rehearsal.has_function() THEN PERFORM rehearsal.receive('recovered-last', 'sent', rehearsal.payload('recovered-last', 'sent'));
  ELSE PERFORM rehearsal.old_webhook('recovered-last', 'sent', rehearsal.payload('recovered-last', 'sent'), true); END IF;
  v_new := public.check_sms_delivery_rate();
  IF v_new ->> 'status' IS DISTINCT FROM 'ok' THEN
    PERFORM rehearsal.fail('W5 a late receipt does not hide that the route delivers again', 'got ' || (v_new ->> 'status') || ', streak ' || (v_new ->> 'racha'));
  END IF;

  -- W6: the one reading that changes on purpose. With two different failures of one message the last
  -- one used to stay; now the first one does, so what the watchdogs say follows the first one.
  FOR r IN SELECT * FROM (VALUES ('two failures', 'ok 0', 'down 17'), ('other way round', 'down 17', 'ok 0')) AS t(name, old, new) LOOP
    PERFORM rehearsal.load(r.name, 'old');
    v_old := public.check_sms_delivery_rate();
    PERFORM rehearsal.load(r.name, 'new');
    v_new := public.check_sms_delivery_rate();
    IF (v_old ->> 'status') || ' ' || (v_old ->> 'racha') IS DISTINCT FROM r.old THEN
      PERFORM rehearsal.fail('W6 ' || r.name || ', control: the old way kept the last failure', v_old::text);
    END IF;
    IF (v_new ->> 'status') || ' ' || (v_new ->> 'racha') IS DISTINCT FROM r.new THEN
      PERFORM rehearsal.fail('W6 ' || r.name || ': the first failure stays', 'got ' || (v_new ->> 'status') || ' ' || (v_new ->> 'racha'));
    END IF;
  END LOOP;
END
$t$;

-- ── Helpers of the races (run.sh) ─────────────────────────────────────────────────────
TRUNCATE public.sms_deliveries;
CREATE TABLE rehearsal.go (label text PRIMARY KEY);
-- The first session waits here with its transaction open until run.sh has seen the second one blocked.
CREATE FUNCTION rehearsal.hold(p_label text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  FOR i IN 1..3000 LOOP
    IF EXISTS (SELECT 1 FROM rehearsal.go g WHERE g.label = p_label) THEN RETURN 'released'; END IF;
    PERFORM pg_sleep(0.01);
  END LOOP;
  RETURN 'timeout';
END;
$$;
-- One client of the burst: the same receipt for every message, one transaction each.
CREATE TABLE rehearsal.burst (id text, client int, status text, at timestamptz, answer jsonb);
CREATE PROCEDURE rehearsal.client(p_client int, p_status text, p_n int) LANGUAGE plpgsql AS $$
DECLARE
  v_id text;
  v jsonb;
BEGIN
  FOR i IN 1..p_n LOOP
    -- half of the messages have the row of our send, half do not
    v_id := 'burst-' || i;
    v := rehearsal.receive(v_id, p_status, rehearsal.payload(v_id, p_status));
    INSERT INTO rehearsal.burst VALUES (v_id, p_client, p_status, now(), v);
    COMMIT;
  END LOOP;
END;
$$;
