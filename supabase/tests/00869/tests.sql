-- Checks of the rehearsal of 00869. The receipts go in as the webhook sends them: as service_role.
CREATE OR REPLACE FUNCTION rehearsal.fail(p_name text, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS
  $$ INSERT INTO rehearsal._t_fail VALUES (p_name, p_detail) $$;
CREATE OR REPLACE FUNCTION rehearsal.sent(p_id text, p_phone text, p_provider text DEFAULT 'digits') RETURNS void LANGUAGE sql AS
  $$ INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, raw_dlr)
     VALUES (p_id, p_phone, p_provider, 'sent', '{"initial_send_response": {"reference": "tg-1"}, "event_type": "otp"}') $$;
-- One receipt, and what the row says after it.
CREATE OR REPLACE FUNCTION rehearsal.receipt(p_id text, p_status int, p_at text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  EXECUTE 'SET LOCAL ROLE service_role';
  -- With the nine decimals of the webhook, unless the date is not one.
  EXECUTE 'SELECT public.apply_digits_sms_receipt($1, $2, $3, $4)' INTO v
    USING p_id, p_status, CASE WHEN p_at ~ 'Z$' THEN rpad(rtrim(p_at, 'Z') || CASE WHEN p_at ~ '\.' THEN '' ELSE '.' END, 29, '0') || 'Z' ELSE p_at END,
          jsonb_build_object('status', p_status, 'reason', 'x');
  EXECUTE 'RESET ROLE';
  RETURN (v ->> 'outcome') || coalesce((SELECT ' ' || d.status || CASE WHEN d.delivered_at IS NULL THEN '' ELSE ' hour' END
                                          FROM public.sms_deliveries d WHERE d.request_id = p_id), ' -');
END $$;

DO $t$
DECLARE
  c record;
  v text;
  v_first timestamptz;
BEGIN
  IF to_regprocedure('public.apply_digits_sms_receipt(text,integer,text,jsonb)') IS NULL THEN
    PERFORM rehearsal.fail('T0 there is a function that stores a receipt of Digits');
  ELSE
    -- Each line is one receipt; a message keeps what the lines before it left.
    FOR c IN SELECT * FROM (VALUES
      (1,  'T1 delivered',                                 'm1', 2, '2026-12-26T19:00:02Z',      'advanced delivered hour'),
      (2,  'T1 the same one again',                        'm1', 2, '2026-12-26T19:00:02Z',      'kept delivered hour'),
      (3,  'T1 a late sent of before',                     'm1', 1, '2026-12-26T19:00:01Z',      'kept delivered hour'),
      (4,  'T1 a failure with no date',                    'm1', 6, NULL,                        'kept delivered hour'),
      (5,  'T1 a newer one takes the delivery back',       'm1', 6, '2026-12-26T19:00:03Z',      'advanced un_delivered'),
      (6,  'T2 sent, over the sent of our record',         'm2', 1, '2026-12-26T19:00:01.1234567Z', 'kept sent'),
      (7,  'T2 delivered at the same instant',             'm2', 2, '2026-12-26T19:00:01.1234567Z', 'advanced delivered hour'),
      (8,  'T2 sent at the same instant, repeated',        'm2', 1, '2026-12-26T19:00:01.1234567Z', 'kept delivered hour'),
      (9,  'T3 refused by the carrier',                    'm3', 3, '2026-12-26T19:00:02Z',      'advanced un_delivered'),
      (10, 'T4 returned',                                  'm4', 6, '2026-12-26T19:00:02Z',      'advanced un_delivered'),
      (11, 'T5 verified on their platform',                'm5', 4, '2026-12-26T19:00:02Z',      'advanced delivered hour'),
      (12, 'T6 delivered with no date',                    'm6', 2, NULL,                        'advanced delivered hour'),
      (13, 'T6 a dated sent after it counts, as they say', 'm6', 1, '2026-12-26T19:00:01Z',      'advanced sent'),
      (14, 'T7 pending changes nothing',                   'm7', 0, '2026-12-26T19:00:02Z',      'ignored sent'),
      (15, 'T7 expired changes nothing',                   'm7', 5, '2026-12-26T19:00:02Z',      'ignored sent'),
      (16, 'T7 a number they may add changes nothing',     'm7', 9, '2026-12-26T19:00:02Z',      'ignored sent'),
      (17, 'T8 a message with no row creates none',        'nobody', 2, '2026-12-26T19:00:02Z',  'no_row -'),
      (18, 'T9 a row of D7 is not touched',                'd7-1', 2, '2026-12-26T19:00:02Z',    'other_provider sent'),
      -- Their seventh decimal says which is newer, whatever the order they arrive in.
      (19, 'T14 delivered',                                'm9', 2, '2026-12-26T19:00:01.1234561Z', 'advanced delivered hour'),
      (20, 'T14 returned a tenth of a microsecond later',  'm9', 6, '2026-12-26T19:00:01.1234562Z', 'advanced un_delivered'),
      (21, 'T14 the other way round: returned',            'm10', 6, '2026-12-26T19:00:01.1234562Z', 'advanced un_delivered'),
      (22, 'T14 and delivered before it',                  'm10', 2, '2026-12-26T19:00:01.1234561Z', 'kept un_delivered'),
      (23, 'T15 a date in another shape is no date',       'm10', 6, 'tomorrow',                    'kept un_delivered')
    ) AS x(n, name, id, st, at, want) ORDER BY n LOOP
      IF c.id <> 'nobody' AND NOT EXISTS (SELECT 1 FROM public.sms_deliveries WHERE request_id = c.id) THEN
        PERFORM rehearsal.sent(c.id, '+5355510000', CASE WHEN c.id LIKE 'd7%' THEN 'd7' ELSE 'digits' END);
      END IF;
      v := rehearsal.receipt(c.id, c.st, c.at);
      IF v IS DISTINCT FROM c.want THEN PERFORM rehearsal.fail(c.name, format('expected [%s], got [%s]', c.want, v)); END IF;
    END LOOP;

    -- T10: what the send recorded stays beside the receipt.
    SELECT raw_dlr #>> '{initial_send_response,reference}' || ' ' || (raw_dlr #>> '{receipt,status}') || ' ' || (raw_dlr #>> '{receipt,reason}')
      INTO v FROM public.sms_deliveries WHERE request_id = 'm3';
    IF v IS DISTINCT FROM 'tg-1 3 x' THEN PERFORM rehearsal.fail('T10 the row keeps our record and says which failure it was', v); END IF;

    -- T11: the hour of the first delivery does not move.
    PERFORM rehearsal.sent('m8', '+5355510000');
    PERFORM rehearsal.receipt('m8', 2, '2026-12-26T19:00:02Z');
    UPDATE public.sms_deliveries SET delivered_at = '2026-12-26T19:00:05Z' WHERE request_id = 'm8' RETURNING delivered_at INTO v_first;
    PERFORM rehearsal.receipt('m8', 4, '2026-12-26T19:09:00Z');
    IF (SELECT delivered_at FROM public.sms_deliveries WHERE request_id = 'm8') <> v_first THEN PERFORM rehearsal.fail('T11 a later delivery keeps the first hour'); END IF;

    -- T12: a client cannot store one.
    BEGIN
      SET LOCAL ROLE authenticated;
      PERFORM public.apply_digits_sms_receipt('m7', 2, NULL, '{}');
      RESET ROLE;
      PERFORM rehearsal.fail('T12 a signed-in client cannot store a receipt');
    EXCEPTION WHEN insufficient_privilege THEN RESET ROLE;
    END;
  END IF;
END
$t$;

-- T13: the watchdog sees a route of Digits that fails, and its e-mail says whose it is.
DO $t$
DECLARE
  v_body text;
  v_who  text;
BEGIN
  FOREACH v_who IN ARRAY ARRAY['digits', 'd7'] LOOP
    TRUNCATE public.sms_deliveries;
    DELETE FROM public.platform_config WHERE key LIKE 'sms_delivery_%' AND key NOT IN ('sms_delivery_fail_streak', 'sms_delivery_min_recipients');
    DELETE FROM net.http_request_queue;
    INSERT INTO public.sms_deliveries (request_id, recipient, provider, status, sent_at)
      SELECT v_who || g, '+535552000' || g, v_who, 'un_delivered', now() - make_interval(mins => g) FROM generate_series(1, 6) g;
    PERFORM public.check_sms_delivery_rate();
    SELECT string_agg(q.body::text, '') INTO v_body FROM net.http_request_queue q;
    IF v_body IS NULL THEN
      PERFORM rehearsal.fail('T13 the watchdog writes about ' || v_who);
    ELSIF (v_who = 'digits') IS DISTINCT FROM (position('Digits Cloud' IN v_body) > 0) OR (v_who = 'digits' AND v_body ~ 'D7') OR (v_who = 'd7' AND v_body !~ 'D7') THEN
      PERFORM rehearsal.fail('T13 the e-mail about ' || v_who || ' names who sent them', left(v_body, 400));
    END IF;
  END LOOP;
END
$t$;
