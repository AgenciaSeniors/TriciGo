-- ── Every change that can arrive late ────────────────────────
-- A is held up on its way. What the service does with each one: it sends A again, and then the owner does B.
-- The first copy of A arrives the last. R1-01 of the fifth round of the cross-review is the first row.
-- run.sh runs this file twice: the second time without the comparison of versions, and then these cases must fail.
DO $t$
DECLARE
  ana  constant uuid := 'a8850000-0000-4000-8000-000000000001';
  m1   constant uuid := '33333333-3333-4333-8333-000000000001';
  m2   constant uuid := '33333333-3333-4333-8333-000000000002';
  luis constant jsonb := rehearsal.driver('Luis Gómez', '51112222', '{"driver_email": "luis@example.com", "driver_license_number": "L-1", "driver_id_number": "90010112345"}');
  rosa constant jsonb := rehearsal.driver('Rosa Díaz', '52223333', '{"driver_email": "rosa@example.com", "driver_license_number": "R-9", "driver_id_number": "91010154321"}');
  v_fleet uuid; c record; v0 uuid; ca uuid; cb uuid; a jsonb; v_after jsonb; v_arrived boolean;
BEGIN
  SELECT df.id INTO v_fleet FROM public.driver_fleets df JOIN public.corporate_accounts co ON co.id = df.corporate_account_id WHERE co.created_by = ana;
  PERFORM rehearsal.ok('L0 there is a fleet', v_fleet IS NOT NULL);
  IF v_fleet IS NULL THEN RETURN; END IF;
  FOR c IN SELECT * FROM (VALUES
    ('L1 an invitation, and its correction',          'nobody',   'invite',  m1, luis, 'invite',  m1, rosa),
    ('L2 an invitation, and the driver taken out',    'nobody',   'invite',  m1, luis, 'remove',  m1, '{}'::jsonb),
    ('L3 one again after a rejection, and taken out', 'rejected', 'invite',  m2, luis, 'remove',  m2, '{}'),
    ('L4 the data of the fleet, twice',               'nobody',   'details', NULL, '{"name": "TaxiHabana", "city": "Cienfuegos", "notes": "A"}', 'details', NULL, '{"name": "Flota del Este", "city": "Santiago", "notes": null}'),
    ('L5 the photo of a licence, twice',              'luis',     'license', m1, '{"license_doc_path": "fleet-docs/a.jpg"}', 'license', m1, '{"license_doc_path": "fleet-docs/b.jpg"}'),
    ('L6 the photo of one person, and then another',  'luis',     'license', m1, '{"license_doc_path": "fleet-docs/a.jpg"}', 'invite',  m1, rosa),
    ('L7 a driver taken out, and invited again',      'luis',     'remove',  m1, '{}', 'invite',  m2, luis),
    ('L8 the photo of a driver, and taken out',       'luis',     'license', m1, '{"license_doc_path": "fleet-docs/a.jpg"}', 'remove',  m1, '{}')
  ) AS x(name, start, a_kind, a_member, a_data, b_kind, b_member, b_data) LOOP
    FOREACH v_arrived IN ARRAY ARRAY[true, false] LOOP
      CONTINUE WHEN NOT v_arrived AND c.name ~ '^L[237] ';  -- B needs what A did, or there is no B.
      DELETE FROM public.fleet_members WHERE fleet_id = v_fleet;
      IF c.start <> 'nobody' THEN
        INSERT INTO public.fleet_members (id, fleet_id, driver_name, driver_phone, status)
        VALUES (m1, v_fleet, 'Luis Gómez', '+5351112222', CASE c.start WHEN 'luis' THEN 'pending_review' ELSE c.start END);
      END IF;
      v0 := rehearsal.version(v_fleet); ca := gen_random_uuid(); cb := gen_random_uuid();
      IF v_arrived THEN
        a := rehearsal.change(ana, v_fleet, ca, ARRAY[v0], c.a_kind, c.a_member, c.a_data);
        PERFORM rehearsal.ok(c.name || ': A is done', a ->> 'success' = 'true' AND rehearsal.version(v_fleet) = ca, a::text);
        v_after := rehearsal.state(v_fleet);
        a := rehearsal.change(ana, v_fleet, ca, ARRAY[v0], c.a_kind, c.a_member, c.a_data);
        PERFORM rehearsal.ok(c.name || ': A again is the same A', a ->> 'success' = 'true' AND rehearsal.state(v_fleet) = v_after, a::text);
      END IF;
      a := rehearsal.change(ana, v_fleet, cb, ARRAY[v0, ca], c.b_kind, c.b_member, c.b_data);
      v_after := rehearsal.state(v_fleet);
      PERFORM rehearsal.ok(c.name || ': B is done, whether A had arrived or not', a ->> 'success' = 'true' AND rehearsal.version(v_fleet) = cb, a::text);
      a := rehearsal.change(ana, v_fleet, ca, ARRAY[v0], c.a_kind, c.a_member, c.a_data);
      PERFORM rehearsal.ok(c.name || ': A arrives the last and B stays, arrived before: ' || v_arrived, rehearsal.state(v_fleet) = v_after, COALESCE(a::text, '-') || ' · ' || rehearsal.state(v_fleet)::text);
      PERFORM rehearsal.ok(c.name || ': and its answer says so', a = jsonb_build_object('error', 'changed', 'last_change', cb), a::text);
      a := rehearsal.change(ana, v_fleet, cb, ARRAY[v0, ca], c.b_kind, c.b_member, c.b_data);
      PERFORM rehearsal.ok(c.name || ': nor does B again', a ->> 'success' = 'true' AND rehearsal.state(v_fleet) = v_after, a::text);
    END LOOP;
  END LOOP;
  PERFORM rehearsal.ok('L9 the company goes by the name of its fleet', rehearsal.state(v_fleet) ->> 'company' = 'Flota del Este' AND rehearsal.state(v_fleet) #>> '{fleet,city}' = 'Santiago', rehearsal.state(v_fleet)::text);
END $t$;
