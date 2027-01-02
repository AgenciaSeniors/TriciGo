-- Checks of 00857. Clients act as PostgREST does: the authenticated role and a JWT subject.
SET client_min_messages = error;
CREATE FUNCTION rehearsal.expect(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail (name, detail) SELECT p_name, p_detail WHERE p_ok IS NOT TRUE;
$$;
CREATE FUNCTION rehearsal.d(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('c8570000-0000-4000-8000-00000000000' || n)::uuid $$;
-- Run one statement as somebody: 'rows <n>', the text it returns, or 'DETAIL: MESSAGE' of its error.
CREATE FUNCTION rehearsal.as(p_who text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_n bigint; v_text text; v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a8570000-0000-4000-8000-00000000000' || p_who, true);
  SET LOCAL ROLE authenticated;
  IF p_sql ~* '^select' THEN EXECUTE p_sql INTO v_text; ELSE EXECUTE p_sql; GET DIAGNOSTICS v_n = ROW_COUNT; v_text := 'rows ' || v_n; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_text;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RESET ROLE;
  RETURN coalesce(nullif(v_detail, ''), SQLSTATE) || ': ' || SQLERRM;
END $$;
-- What disputeService.respondToDispute sends (all versions), with the clock of a phone one hour ahead.
CREATE FUNCTION rehearsal.answer(p_n int, p_text text) RETURNS text LANGUAGE sql AS $$
  SELECT rehearsal.as('3', format($q$UPDATE public.ride_disputes SET respondent_message = %L, respondent_evidence_urls = '{}',
    respondent_replied_at = now() + interval '1 hour', status = 'under_review' WHERE id = %L AND respondent_id = 'a8570000-0000-4000-8000-000000000003'$q$, p_text, rehearsal.d(p_n))) $$;
CREATE FUNCTION rehearsal.state(p_n int) RETURNS text LANGUAGE sql AS $$
  SELECT status || '|' || coalesce(respondent_message, '-') || '|' || coalesce((respondent_replied_at <= now())::text, '-') FROM public.ride_disputes WHERE id = rehearsal.d(p_n) $$;

-- 1. The answer: once, while it is open or under review.
SELECT rehearsal.expect('1a an open dispute is answered, with the time of the server', a = 'rows 1' AND rehearsal.state(1) = 'under_review|Hubo un desvío|true', a || ' ' || rehearsal.state(1)) FROM rehearsal.answer(1, 'Hubo un desvío') a;
SELECT rehearsal.expect('1b the second answer is refused and says why', a = 'dispute_already_answered: Ya respondiste esta disputa. Tu respuesta quedó guardada.' AND rehearsal.state(1) = 'under_review|Hubo un desvío|true', a || ' ' || rehearsal.state(1)) FROM rehearsal.answer(1, 'Otra versión') a;
SELECT rehearsal.expect('1c one the team took is still answered', a = 'rows 1' AND rehearsal.state(2) = 'under_review|Yo la vi|true', a || ' ' || rehearsal.state(2)) FROM rehearsal.answer(2, 'Yo la vi') a;
SELECT rehearsal.expect('1d ' || s || ' is not answered nor opened again', a = 'dispute_closed: Esta disputa ya no espera tu respuesta.' AND rehearsal.state(n) = s || '|-|-', a || ' ' || rehearsal.state(n))
FROM (VALUES (3, 'escalated'), (4, 'resolved_rider'), (5, 'closed')) v(n, s), rehearsal.answer(n, 'Tarde') a;
SELECT rehearsal.expect('1e nor a blank answer', a LIKE 'dispute_answer_empty: %' AND rehearsal.state(8) = 'open|-|-', a) FROM unnest(ARRAY['  ', E'\n\t ']) blank, rehearsal.answer(8, blank) a;
SELECT rehearsal.expect('1f an update that only moves the state is not an answer', a LIKE 'dispute_answer_empty: %', a)
FROM rehearsal.as('3', format('UPDATE public.ride_disputes SET status = %L WHERE id = %L', 'resolved_driver', rehearsal.d(8))) a;
SELECT rehearsal.as('3', format($q$UPDATE public.ride_disputes SET respondent_message = 'x', status = 'resolved_driver', priority = 'low', assigned_to = respondent_id, description = 'y', refund_amount_trc = 5 WHERE id = %L$q$, rehearsal.d(8)));
SELECT rehearsal.expect('1g with the answer nothing else changes',
  status = 'under_review' AND respondent_message = 'x' AND priority = 'normal' AND assigned_to IS NULL AND description = 'Me cobró de más' AND refund_amount_trc IS NULL, to_jsonb(d)::text)
FROM public.ride_disputes d WHERE id = rehearsal.d(8);
SELECT rehearsal.expect('1h whoever opened it does not update it', a = 'rows 0', a) FROM rehearsal.as('1', format($q$UPDATE public.ride_disputes SET respondent_message = 'x' WHERE id = %L$q$, rehearsal.d(9))) a;
SELECT rehearsal.expect('1i an admin still resolves', a = 'rows 1' AND rehearsal.state(1) = 'resolved_driver|Hubo un desvío|true', a || rehearsal.state(1))
FROM rehearsal.as('8', format($q$UPDATE public.ride_disputes SET status = 'resolved_driver', resolution_notes = 'x' WHERE id = %L$q$, rehearsal.d(1))) a;
SELECT rehearsal.expect('1j and once resolved the answer does not open it again', a LIKE 'dispute_already_answered: %' AND rehearsal.state(1) LIKE 'resolved_driver|%', a || rehearsal.state(1)) FROM rehearsal.answer(1, 'Otra') a;

-- 2. The notes.
CREATE FUNCTION rehearsal.notes(p_who text, p_n int) RETURNS text LANGUAGE plpgsql AS $$
BEGIN RETURN rehearsal.as(p_who, format('SELECT coalesce(string_agg(notes, %L), %L) FROM public.ride_dispute_notes WHERE dispute_id = %L', ',', 'none', rehearsal.d(p_n))); END $$;
SELECT rehearsal.expect('2a an operator writes them', a LIKE '%"success": true%', a)
FROM rehearsal.as('7', format('SELECT public.ops_update_dispute(%L, %L, %L, %L)::text', rehearsal.d(9), 'notes', 'open', ' Pedir capturas ')) a;
SELECT rehearsal.expect('2b the team reads them: ' || who, rehearsal.notes(who, 9) = 'Pedir capturas', rehearsal.notes(who, 9)) FROM unnest(ARRAY['7', '8']) who;
SELECT rehearsal.expect('2c the parties and marketing do not: ' || who, rehearsal.notes(who, 9) = 'none', rehearsal.notes(who, 9)) FROM unnest(ARRAY['1', '3', 'a']) who;
SELECT rehearsal.expect('2d the parties still read the whole row, without the notes: ' || who, a LIKE '%"admin_notes":null%' AND a LIKE '%Me cobró de más%', a)
FROM unnest(ARRAY['1', '3']) who, rehearsal.as(who, format('SELECT row_to_json(d)::text FROM (SELECT * FROM public.ride_disputes WHERE id = %L) d', rehearsal.d(9))) a;
SELECT rehearsal.expect('2e the notes of before moved', rehearsal.notes('8', 4) = 'Nota vieja 4' AND (SELECT count(*) = 0 FROM public.ride_disputes WHERE admin_notes IS NOT NULL), rehearsal.notes('8', 4));
SELECT rehearsal.expect('2f nobody writes the column again, not even an admin', a LIKE '23514: %', a)
FROM rehearsal.as('8', format($q$UPDATE public.ride_disputes SET admin_notes = 'x' WHERE id = %L$q$, rehearsal.d(9))) a;
SELECT rehearsal.expect('2g0 anon has nothing on the table', count(*) = 0 AND to_regclass('public.ride_dispute_notes') IS NOT NULL) FROM information_schema.role_table_grants WHERE table_name = 'ride_dispute_notes' AND grantee IN ('anon', 'PUBLIC');
SELECT rehearsal.expect('2g a client does not write the table: ' || who || ' ' || q, a LIKE '42501: %', a)
FROM unnest(ARRAY['3', '7', '8']) who, unnest(ARRAY['UPDATE public.ride_dispute_notes SET notes = NULL', 'INSERT INTO public.ride_dispute_notes (dispute_id) VALUES (rehearsal.d(1))']) q,
  rehearsal.as(who, replace(q, 'rehearsal.d(1)', quote_literal(rehearsal.d(1)))) a;
UPDATE public.users SET role = 'operator' WHERE id = 'a8570000-0000-4000-8000-000000000003';
SELECT rehearsal.expect('2i whoever of the team is a party does not read them', rehearsal.notes('3', 9) = 'none' AND rehearsal.notes('7', 9) = 'Pedir capturas', rehearsal.notes('3', 9));
UPDATE public.users SET role = 'driver' WHERE id = 'a8570000-0000-4000-8000-000000000003';
SELECT rehearsal.expect('2h blank notes clear them', rehearsal.as('7', format('SELECT public.ops_update_dispute(%L, %L, %L, %L)::text', rehearsal.d(9), 'notes', 'open', '')) LIKE '%true%' AND rehearsal.notes('7', 9) = 'none', rehearsal.notes('7', 9));

-- 3. The retention of two years clears the notes of a closed case and keeps those of an open one.
SELECT rehearsal.expect('3 the two old closed cases had notes', rehearsal.notes('8', 6) = 'Nota vieja 6' AND rehearsal.notes('8', 0) = 'Nota vieja 0');
SELECT public.anonymize_old_rides();
SELECT rehearsal.expect('3a', rehearsal.notes('8', 6) = 'none' AND rehearsal.notes('8', 0) = 'none' AND rehearsal.notes('8', 7) = 'Nota vieja 7' AND rehearsal.notes('8', 4) = 'Nota vieja 4',
  concat_ws(',', rehearsal.notes('8', 6), rehearsal.notes('8', 0), rehearsal.notes('8', 7), rehearsal.notes('8', 4)));
DELETE FROM public.ride_disputes WHERE id = rehearsal.d(7);
SELECT rehearsal.expect('3b the notes go with their dispute', rehearsal.notes('8', 7) = 'none', rehearsal.notes('8', 7));
