-- Checks of the rehearsal of 00820. Each check that does not hold inserts a row into
-- rehearsal._t_fail; run.sh prints them as FAIL lines.
SET client_min_messages = warning;

CREATE FUNCTION rehearsal.ok(p_name text, p_cond boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN INSERT INTO rehearsal._t_fail VALUES (p_name, left(p_detail, 300)); END IF;
END $$;
CREATE FUNCTION rehearsal.mv(p_sub text, p_args text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user(p_sub, 'authenticated', 'SELECT * FROM public.get_my_wallet_movements(' || p_args || ')') $$;

DO $t$
DECLARE
  c_r constant text := 'a1000000-0000-4000-8000-000000000001';
  c_d constant text := 'd1000000-0000-4000-8000-000000000001';
  c_s constant text := 'a1000000-0000-4000-8000-000000000002';
  c_a constant text := 'ad000000-0000-4000-8000-000000000001';
  v   jsonb;
  m   jsonb;
  d   jsonb;
  v_n integer;
  v_x text;
  v_place record;
BEGIN
  v := rehearsal.mv(c_r, '''ac000000-0000-4000-8000-000000000001'', ''all'', 50');
  SELECT jsonb_object_agg(right(x ->> 'transaction_id', 2), x) INTO m FROM jsonb_array_elements(v) x;

  -- T1: the text stored with her own movements, as it is, without the spaces around it.
  PERFORM rehearsal.ok('T1 the note of the team in an adjustment',
    m -> '01' ->> 'description' = E'Devolución del viaje del 12/12\n<b>https://evil.example</b>', m ->> '01');
  PERFORM rehearsal.ok('T1b the reference of a ride, for the rider', m -> '02' ->> 'description' = 'Pago de viaje #e1000000', m ->> '02');
  PERFORM rehearsal.ok('T1c the code of a bonus', m -> '03' ->> 'description' = 'Bono de referido - codigo ROSA12', m ->> '03');
  PERFORM rehearsal.ok('T1d the exchange rate and the reversal, which the title already says, have none',
    m -> '04' ? 'description' AND m -> '04' ->> 'description' IS NULL AND m -> '07' ? 'description' AND m -> '07' ->> 'description' IS NULL, v::text);
  d := rehearsal.mv(c_d, '''ac000000-0000-4000-8000-000000000002''');
  PERFORM rehearsal.ok('T1e the reference of a ride that the rider paid, for the driver',
    jsonb_array_length(d) = 1 AND d -> 0 ->> 'description' = 'Pago de viaje #e1000000', d::text);

  -- T2: a gift never says it here: its note goes in gift_note, only to its two people.
  PERFORM rehearsal.ok('T2 a gift has its note and no description, for who sent it',
    m -> '05' ->> 'gift_note' = 'Para el café' AND m -> '05' ? 'description' AND m -> '05' ->> 'description' IS NULL, m ->> '05');
  PERFORM rehearsal.ok('T2b a gift without its transfer says neither',
    m -> '06' ->> 'gift_note' IS NULL AND m -> '06' ? 'description' AND m -> '06' ->> 'description' IS NULL, m ->> '06');
  d := rehearsal.mv(c_s, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000005''');
  PERFORM rehearsal.ok('T2c the gift opened from its notice has its note and no description',
    jsonb_array_length(d) = 1 AND d -> 0 ->> 'gift_note' = 'Para el café' AND d -> 0 ? 'description' AND d -> 0 ->> 'description' IS NULL, d::text);

  PERFORM rehearsal.ok('T2d a gift of the team says the note the team wrote',
    m -> '17' ->> 'kind' = 'gift' AND m -> '17' ->> 'gift_note' IS NULL AND m -> '17' ->> 'description' = 'Gracias por tu paciencia', m ->> '17');
  d := rehearsal.mv(c_r, 'p_gift_transfer_id => ''cf000000-0000-4000-8000-000000000017''');
  PERFORM rehearsal.ok('T2e and when it is opened from its notice',
    jsonb_array_length(d) = 1 AND d -> 0 ->> 'description' = 'Gracias por tu paciencia', d::text);
  PERFORM rehearsal.ok('T2f what a person wrote in an old transfer stays out', m -> '18' ? 'description' AND m -> '18' ->> 'description' IS NULL, m ->> '18');

  -- T3: nothing stored is null, never an empty text; a long text is cut at 500 characters.
  PERFORM rehearsal.ok('T3 nothing stored, or only spaces, is null',
    m -> '08' ? 'description' AND m -> '08' ->> 'description' IS NULL AND m -> '09' ->> 'description' IS NULL, (m ->> '08') || (m ->> '09'));
  PERFORM rehearsal.ok('T3b a long text is cut at 500 characters', m -> '10' ->> 'description' = repeat('á', 500), length(m -> '10' ->> 'description')::text);

  PERFORM rehearsal.ok('T3c without the ends of line around it, and null when there is nothing else',
    m -> '14' ->> 'description' = 'Nota con saltos' AND m -> '15' ? 'description' AND m -> '15' ->> 'description' IS NULL, (m ->> '14') || (m ->> '15'));
  PERFORM rehearsal.ok('T3d the cut counts from its first letter and leaves no space at the end', m -> '16' ->> 'description' = repeat('b', 499), m ->> '16');

  -- T4: only the movements of a personal wallet of the caller, for the staff too.
  PERFORM rehearsal.ok('T4 no text of someone else, of the hold or of the company',
    position('Sara' IN v::text) = 0 AND position('Retención' IN v::text) = 0 AND position('empresa' IN v::text) = 0, v::text);
  FOREACH v_x IN ARRAY ARRAY['06', '02', '08', '0c'] LOOP
    d := rehearsal.mv(c_r, format('%L', 'ac000000-0000-4000-8000-0000000000' || v_x));
    PERFORM rehearsal.ok('T4b wallet ' || v_x || ' is refused to R', d ->> 'detail' = 'wallet_movements_not_owner', d::text);
  END LOOP;
  d := rehearsal.mv(c_a, '''ac000000-0000-4000-8000-000000000001''');
  PERFORM rehearsal.ok('T4c an admin does not read R''s texts here', d ->> 'detail' = 'wallet_movements_not_owner', d::text);
  d := rehearsal.as_user(c_r, 'anon', 'SELECT * FROM public.get_my_wallet_movements(''ac000000-0000-4000-8000-000000000001'')');
  PERFORM rehearsal.ok('T4d anon cannot run it', d ->> 'error' = '42501' AND d ->> 'detail' IS DISTINCT FROM 'wallet_movements_unauthenticated', d::text);
  d := rehearsal.as_user('', 'authenticated', 'SELECT * FROM public.get_my_wallet_movements(''ac000000-0000-4000-8000-000000000001'')');
  PERFORM rehearsal.ok('T4e without a session it is refused', d ->> 'detail' = 'wallet_movements_unauthenticated', d::text);

  -- T8: each place of the server that writes in the ledger, and some that nobody knows. The technical ones
  -- and the unknown ones keep their title (kind, type, reference) and their amount: T6 compares them too.
  d := rehearsal.mv(c_r, '''ac000000-0000-4000-8000-000000000007'', ''all'', 100');
  SELECT count(*) INTO v_n FROM rehearsal.places;
  PERFORM rehearsal.ok('T8 the wallet has one movement of each place', jsonb_array_length(d) = v_n AND v_n >= 72, d::text);
  FOR v_place IN SELECT * FROM rehearsal.places ORDER BY n LOOP
    SELECT x INTO m FROM jsonb_array_elements(d) x WHERE (x ->> 'transaction_id')::uuid = rehearsal.place_id(v_place.n);
    PERFORM rehearsal.ok(CASE WHEN v_place.shown THEN 'T8a shows the text of ' ELSE 'T8b hides the text of ' END || v_place.key,
      m ? 'description' AND (m ->> 'description') IS NOT DISTINCT FROM CASE WHEN v_place.shown THEN coalesce(v_place.reads, btrim(v_place.words)) END, m::text);
    PERFORM rehearsal.ok('T8c with its title and its amount: ' || v_place.key,
      (m ->> 'net_amount')::integer = 1000 + v_place.n AND m ->> 'txn_type' = v_place.type AND m ->> 'kind' IS NOT NULL AND m ->> 'reference_category' IS NOT NULL, m::text);
  END LOOP;
  PERFORM rehearsal.ok('T8d the key never comes out', position(':x' IN d::text) = 0 AND position('admin_adjust' IN d::text) = 0, d::text);
  d := rehearsal.as_user(c_r, 'authenticated', 'SELECT public._wallet_movement_text(''admin_adjust:x'', ''Fundador'')');
  PERFORM rehearsal.ok('T8e a person cannot run the list', d ->> 'error' = '42501', d::text);

  -- T5: the fields are the ones of 00778 and this one; what 00778 leaves out stays out.
  SELECT string_agg(DISTINCT k, ',' ORDER BY k) INTO v_x FROM jsonb_array_elements(v) x, jsonb_object_keys(x) k;
  PERFORM rehearsal.ok('T5 the fields of 00778 and the description',
    v_x = 'account_id,account_type,created_at,description,gift_note,gift_reversed,has_more,kind,leg_amounts,net_amount,payment_intent_id,reference_category,ride_id,transaction_id,txn_status,txn_type', v_x);
  PERFORM rehearsal.ok('T5b no names, staff or peer ids, balances, metadata or keys',
    position('ad000000' IN v::text) = 0 AND position(c_s IN v::text) = 0 AND position(c_d IN v::text) = 0 AND position('777001' IN v::text) = 0
    AND position('secret' IN v::text) = 0 AND position('980' IN v::text) = 0 AND position('Ana' IN v::text) = 0, v::text);

  -- T6: every reading, without the new field, is the one of 00778: rows, order, pages and refusals.
  SELECT count(*), string_agg(b.sub || ' ' || b.args, '; ') INTO v_n, v_x
    FROM rehearsal.before b
    CROSS JOIN LATERAL (SELECT rehearsal.as_user(b.sub, b.role, 'SELECT * FROM public.get_my_wallet_movements(' || b.args || ')') AS a) n
   WHERE CASE WHEN jsonb_typeof(n.a) = 'array'
              THEN (SELECT coalesce(jsonb_agg(x - 'description' ORDER BY o), '[]') FROM jsonb_array_elements(n.a) WITH ORDINALITY e(x, o))
              ELSE n.a END IS DISTINCT FROM b.answer;
  PERFORM rehearsal.ok('T6 nothing else changed', v_n = 0, left(v_x, 300));
  SELECT count(*) FILTER (WHERE jsonb_typeof(answer) = 'array' AND jsonb_array_length(answer) > 0) INTO v_n FROM rehearsal.before;
  PERFORM rehearsal.ok('T6b the readings compared bring rows', v_n >= 25, v_n::text);
  SELECT count(*) INTO v_n FROM pg_proc WHERE proname = 'get_my_wallet_movements';
  PERFORM rehearsal.ok('T7 there is one function with that name', v_n = 1, v_n::text);
END
$t$;
