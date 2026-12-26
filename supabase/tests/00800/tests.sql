-- 00800: what the driver Help reads and who can change it.
-- Nothing here is rolled back: a failure recorded inside a transaction that ends in ROLLBACK is lost.
\set ON_ERROR_STOP on
CREATE FUNCTION rehearsal.act(p_role text, p_user uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('role', p_role, true),
          set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), true);
END $f$;
GRANT EXECUTE ON FUNCTION rehearsal.act(text, uuid) TO PUBLIC;
CREATE FUNCTION rehearsal.fail(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE
$f$;
GRANT EXECUTE ON FUNCTION rehearsal.fail(text, boolean, text) TO PUBLIC;

-- Without the migration there is nothing to read: every check below would raise.
DO $t$
BEGIN
  PERFORM rehearsal.fail('F0 the table exists', to_regclass('public.support_faqs') IS NOT NULL);
  PERFORM rehearsal.fail('F0 the writer exists',
    to_regprocedure('public.admin_save_support_faq(text,text,integer,jsonb)') IS NOT NULL);
END $t$;
SELECT to_regclass('public.support_faqs') IS NOT NULL AS ready \gset
\if :ready

CREATE TABLE rehearsal.seed AS SELECT * FROM public.support_faqs;
GRANT SELECT ON rehearsal.seed TO PUBLIC;

-- Seeds
DO $t$
DECLARE v_n integer;
BEGIN
  SELECT count(*) INTO v_n FROM public.support_faqs WHERE audience = 'driver' AND is_active;
  PERFORM rehearsal.fail('S1 twelve published questions', v_n = 12, v_n::text);
  PERFORM rehearsal.fail('S2 no answer quotes a figure that nobody keeps up to date',
    NOT EXISTS (SELECT 1 FROM public.support_faqs WHERE concat(answer_es, answer_en, answer_pt) ~ '[0-9]'));
  PERFORM rehearsal.fail('S3 paying from Cuba is said where it is asked',
    (SELECT answer_es ~ 'Desde Cuba no se puede' AND answer_es ~ 'tricigo.com/recargar' FROM public.support_faqs WHERE topic = 'topup'));
  -- The rest are about parts of the app that only open with an approved account.
  PERFORM rehearsal.fail('S4 which ones are also for who is not approved', (SELECT string_agg(topic, ',' ORDER BY sort_order)
    FROM public.support_faqs WHERE before_approval) = 'approval,documents,notifications,topup,payment,pricing,vehicles,coverage');
END $t$;

-- Who reads what
BEGIN;
UPDATE public.support_faqs SET is_active = false WHERE topic = 'coverage';
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000003');
SELECT rehearsal.fail('R1 a driver reads the published ones only', count(*) = 11, count(*)::text) FROM public.support_faqs;
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000001');
SELECT rehearsal.fail('R2 an admin reads all', count(*) = 12, count(*)::text) FROM public.support_faqs;
COMMIT;
UPDATE public.support_faqs SET is_active = true WHERE topic = 'coverage';

DO $t$
DECLARE v_who text; v_uid uuid; v_state text;
BEGIN
  -- Nobody writes the table directly: not anon, not a driver, not the team
  FOR v_who, v_uid IN VALUES ('anon', NULL::uuid), ('authenticated', '00000000-0000-4000-8000-000000000003'),
      ('authenticated', '00000000-0000-4000-8000-000000000004'), ('authenticated', '00000000-0000-4000-8000-000000000005'),
      ('authenticated', '00000000-0000-4000-8000-000000000001') LOOP
    FOREACH v_state IN ARRAY ARRAY['INSERT INTO public.support_faqs (topic) VALUES (''hack'')',
        'UPDATE public.support_faqs SET answer_es = ''x''', 'DELETE FROM public.support_faqs', 'TRUNCATE public.support_faqs'] LOOP
      BEGIN
        PERFORM rehearsal.act(v_who, v_uid);
        EXECUTE v_state;
        RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
      EXCEPTION WHEN insufficient_privilege THEN NULL;
        WHEN OTHERS THEN
          PERFORM set_config('role', 'none', true);
          PERFORM rehearsal.fail('W1 ' || v_who || ' ' || left(v_state, 24), false, SQLERRM);
      END;
      PERFORM set_config('role', 'none', true);
    END LOOP;
  END LOOP;
  BEGIN
    PERFORM rehearsal.act('anon');
    PERFORM count(*) FROM public.support_faqs;
    RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
    WHEN OTHERS THEN
      PERFORM set_config('role', 'none', true);
      PERFORM rehearsal.fail('R3 anon does not read', false, SQLERRM);
  END;
  PERFORM set_config('role', 'none', true);
  BEGIN
    PERFORM rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000003');
    PERFORM updated_by FROM public.support_faqs;
    RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
    WHEN OTHERS THEN
      PERFORM set_config('role', 'none', true);
      PERFORM rehearsal.fail('R4 a driver does not read who wrote it', false, SQLERRM);
  END;
  PERFORM set_config('role', 'none', true);
END $t$;

-- The writer
CREATE FUNCTION rehearsal.faq(p_more jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $f$
  SELECT jsonb_build_object('question_es', '¿Qué?', 'answer_es', 'Esto.', 'question_en', 'What?', 'answer_en', 'This.',
    'question_pt', 'O quê?', 'answer_pt', 'Isto.', 'alternates', '["otra forma", "  "]'::jsonb, 'sort_order', 5, 'is_active', true,
    'before_approval', false) || p_more
$f$;
GRANT EXECUTE ON FUNCTION rehearsal.faq(jsonb) TO PUBLIC;
BEGIN;
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000003');
SELECT rehearsal.fail('W2 a driver cannot save', r ->> 'error' = 'forbidden', r::text)
  FROM public.admin_save_support_faq('driver', 'topup', 1, rehearsal.faq()) r;
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000001');
SELECT rehearsal.fail('W3 an admin saves', r = '{"success": true, "revision": 2}', r::text)
  FROM public.admin_save_support_faq('driver', 'topup', 1, rehearsal.faq()) r;
SELECT rehearsal.fail('W4 the second editor is told', r ->> 'error' = 'faq_changed' AND r ->> 'revision' = '2', r::text)
  FROM public.admin_save_support_faq('driver', 'topup', 1, rehearsal.faq('{"answer_es": "Pisar"}')) r;
SELECT rehearsal.fail('W4 and does not overwrite', answer_es = 'Esto.' AND alternates = ARRAY['otra forma'] AND sort_order = 5, answer_es)
  FROM public.support_faqs WHERE topic = 'topup';
SELECT rehearsal.fail('W12 and who it is for is what the editor marked', before_approval = false AND s.was, before_approval::text)
  FROM public.admin_support_faqs() JOIN (SELECT topic, before_approval AS was FROM rehearsal.seed) s USING (topic) WHERE topic = 'topup';
SELECT rehearsal.fail('W5 publishing needs the three languages',
    r ->> 'error' = 'faq_incomplete' AND r -> 'missing' = '["answer_pt"]', r::text)
  FROM public.admin_save_support_faq('driver', 'topup', 2, rehearsal.faq('{"answer_pt": "  "}')) r;
SELECT rehearsal.fail('W6 a draft can be incomplete', r ->> 'success' = 'true', r::text)
  FROM public.admin_save_support_faq('driver', 'topup', 2, rehearsal.faq('{"answer_pt": "", "is_active": false}')) r;
SELECT rehearsal.fail('W7 a new topic', r = '{"success": true, "revision": 1}', r::text)
  FROM public.admin_save_support_faq('driver', 'lluvia', 0, rehearsal.faq('{"before_approval": true}')) r;
SELECT rehearsal.fail('W12 a new one too', before_approval) FROM public.admin_support_faqs() WHERE topic = 'lluvia';
SELECT rehearsal.fail('W8 the same new topic twice', r ->> 'error' = 'faq_changed', r::text)
  FROM public.admin_save_support_faq('driver', 'lluvia', 0, rehearsal.faq()) r;
SELECT rehearsal.fail('W9 a topic that is not there', r ->> 'error' = 'faq_not_found', r::text)
  FROM public.admin_save_support_faq('driver', 'nada', 3, rehearsal.faq()) r;
SELECT rehearsal.fail('W10 ' || c.what, r.r ->> 'error' = c.expected, r.r::text)
  FROM (VALUES
    ('another audience', 'rider', 'topup', 1, '{}'::jsonb, 'invalid_topic'),
    ('a topic with spaces', 'driver', 'mi tema', 0, '{}', 'invalid_topic'),
    ('a long answer', 'driver', 'dispatch', 1, jsonb_build_object('answer_es', repeat('a', 901)), 'invalid_faq'),
    ('a long question', 'driver', 'dispatch', 1, jsonb_build_object('question_en', repeat('a', 161)), 'invalid_faq'),
    ('a text that is a number', 'driver', 'dispatch', 1, '{"answer_es": 5}', 'invalid_faq'),
    ('nine alternates', 'driver', 'dispatch', 1, '{"alternates": ["1","2","3","4","5","6","7","8","9"]}', 'invalid_faq'),
    ('an order that is not a number', 'driver', 'dispatch', 1, '{"sort_order": "1"}', 'invalid_faq'),
    ('a negative order', 'driver', 'dispatch', 1, '{"sort_order": -1}', 'invalid_faq'),
    ('published as text', 'driver', 'dispatch', 1, '{"is_active": "true"}', 'invalid_faq'),
    ('who it is for as text', 'driver', 'dispatch', 1, '{"before_approval": "true"}', 'invalid_faq'),
    ('who it is for left out', 'driver', 'dispatch', 1, '{"before_approval": null}', 'invalid_faq'),
    ('no revision', 'driver', 'dispatch', NULL, '{}', 'invalid_faq')
  ) AS c(what, audience, topic, revision, more, expected),
  LATERAL (SELECT public.admin_save_support_faq(c.audience, c.topic, c.revision, rehearsal.faq(c.more)) AS r) r;
SELECT rehearsal.act('none');
SELECT rehearsal.fail('W11 every save leaves who, before and after',
    count(*) = 3 AND bool_and(admin_id = '00000000-0000-4000-8000-000000000001')
    AND bool_or(target_id = 'driver/topup' AND old_values ->> 'answer_es' LIKE 'Desde Cuba%' AND new_values ->> 'answer_es' = 'Esto.')
    AND bool_or(target_id = 'driver/lluvia' AND old_values IS NULL), count(*)::text)
  FROM public.admin_actions WHERE action = 'save_support_faq';
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000001');
SELECT rehearsal.fail('P1 the panel sees who edited', count(*) = 13 AND count(*) FILTER (WHERE editor = 'Ana Admin') = 2, count(*)::text)
  FROM public.admin_support_faqs();
COMMIT;
DO $t$
BEGIN
  PERFORM rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000003');
  PERFORM count(*) FROM public.admin_support_faqs();
  PERFORM set_config('role', 'none', true);
  PERFORM rehearsal.fail('P2 a driver does not get the panel list', false);
EXCEPTION WHEN insufficient_privilege THEN PERFORM set_config('role', 'none', true);
END $t$;

-- The whole team edits (Eduardo, 2026-12-23), so every text keeps who wrote it and can be brought back
DO $t$
BEGIN
  PERFORM rehearsal.fail('H0 the history exists', to_regprocedure('public.admin_support_faq_history(text,text)') IS NOT NULL);
END $t$;
SELECT to_regprocedure('public.admin_support_faq_history(text,text)') IS NOT NULL AS history \gset
BEGIN;
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000004');
SELECT rehearsal.fail('T1 marketing saves', r = '{"success": true, "revision": 2}', r::text)
  FROM public.admin_save_support_faq('driver', 'offers', 1, rehearsal.faq('{"answer_es": "De Marta."}')) r;
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000005');
SELECT rehearsal.fail('T2 the operator saves over it', r = '{"success": true, "revision": 3}', r::text)
  FROM public.admin_save_support_faq('driver', 'offers', 2, rehearsal.faq('{"answer_es": "De Oscar.", "is_active": false}')) r;
COMMIT;
DO $t$
DECLARE v_uid uuid; v_n integer;
BEGIN
  FOREACH v_uid IN ARRAY ARRAY['00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000005']::uuid[] LOOP
    BEGIN
      PERFORM rehearsal.act('authenticated', v_uid);
      SELECT count(*) INTO v_n FROM public.admin_support_faqs();
    EXCEPTION WHEN insufficient_privilege THEN v_n := -1;
    END;
    PERFORM set_config('role', 'none', true);
    PERFORM rehearsal.fail('T3 marketing and the operator get the whole list, withdrawn ones too', v_n = 13, v_uid || ' ' || v_n);
  END LOOP;
END $t$;
\if :history
-- What another action leaves about the same question is not one of its texts.
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values)
VALUES ('00000000-0000-4000-8000-000000000001', 'other', 'support_faq', 'driver/offers', '{"revision": 9}'),
       ('00000000-0000-4000-8000-000000000001', 'save_support_faq', 'other', 'driver/offers', '{"revision": 8}');
BEGIN;
SELECT rehearsal.act('authenticated', '00000000-0000-4000-8000-000000000004');
SELECT rehearsal.fail('H1 every text it had, the newest first, and who wrote it',
    string_agg(concat_ws(' ', h.revision, h.editor, h.is_active, left(h.answer_es, 9)), ' | ' ORDER BY h.n)
      = '3 Oscar Operador f De Oscar. | 2 Marta Marketing t De Marta. | 1 t ' || (SELECT left(s.answer_es, 9) FROM rehearsal.seed s WHERE s.topic = 'offers'),
    string_agg(concat_ws(' ', h.revision, h.editor, h.is_active, left(h.answer_es, 9)), ' | ' ORDER BY h.n))
  FROM (SELECT *, row_number() OVER () AS n FROM public.admin_support_faq_history('driver', 'offers')) h;
SELECT rehearsal.fail('H2 the first one is the text of the migration, in the three languages and with its date',
    count(*) = 1 AND bool_and((h.question_es, h.answer_es, h.question_en, h.answer_en, h.question_pt, h.answer_pt, h.alternates, h.before_approval, h.saved_at)
      = (s.question_es, s.answer_es, s.question_en, s.answer_en, s.question_pt, s.answer_pt, s.alternates, s.before_approval, s.updated_at)), count(*)::text)
  FROM public.admin_support_faq_history('driver', 'offers') h JOIN rehearsal.seed s ON s.topic = 'offers' WHERE h.revision = 1;
SELECT rehearsal.fail('H3 bringing it back is one more save, with the same rules', r = '{"success": true, "revision": 4}', r::text)
  FROM public.admin_support_faq_history('driver', 'offers') h
  CROSS JOIN LATERAL public.admin_save_support_faq('driver', 'offers', 3,
    (to_jsonb(h) - ARRAY['revision', 'saved_at', 'editor']) || '{"sort_order": 40}') r
 WHERE h.revision = 1;
SELECT rehearsal.fail('H3 the drivers read that text again', f.answer_es = s.answer_es AND f.answer_pt = s.answer_pt AND f.is_active, f.answer_es)
  FROM public.support_faqs f JOIN rehearsal.seed s USING (topic) WHERE f.topic = 'offers';
SELECT rehearsal.fail('H4 and nothing of what there was is lost', string_agg(h.revision || ' ' || COALESCE(h.editor, '-'), ',' ORDER BY h.revision)
      = '1 -,2 Marta Marketing,3 Oscar Operador,4 Marta Marketing', string_agg(h.revision || ' ' || COALESCE(h.editor, '-'), ',' ORDER BY h.revision))
  FROM public.admin_support_faq_history('driver', 'offers') h;
SELECT rehearsal.fail('H5 ' || c.what, (SELECT count(*) FROM public.admin_support_faq_history(c.audience, c.topic)) = c.n)
  FROM (VALUES ('nobody has edited this one', 'driver', 'dispatch', 0), ('one written in the panel starts with its author', 'driver', 'lluvia', 1),
               ('a question that is not there', 'driver', 'nada', 0), ('another audience', 'rider', 'offers', 0)) AS c(what, audience, topic, n);
COMMIT;
DO $t$
DECLARE v_who text; v_uid uuid;
BEGIN
  FOR v_who, v_uid IN VALUES ('anon', NULL::uuid), ('authenticated', '00000000-0000-4000-8000-000000000003'), ('authenticated', NULL) LOOP
    BEGIN
      PERFORM rehearsal.act(v_who, v_uid);
      PERFORM count(*) FROM public.admin_support_faq_history('driver', 'offers');
      RAISE EXCEPTION 'allowed' USING ERRCODE = 'P0099';
    EXCEPTION WHEN insufficient_privilege THEN NULL;
      WHEN OTHERS THEN
        PERFORM set_config('role', 'none', true);
        PERFORM rehearsal.fail('H6 the history is for the team', false, v_who || ' ' || SQLERRM);
    END;
    PERFORM set_config('role', 'none', true);
  END LOOP;
END $t$;
\endif
\endif
