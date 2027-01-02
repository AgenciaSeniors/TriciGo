-- What one search reads, and which places it gives, the way each kind of plan runs it. plpgsql uses the two:
-- a custom plan in its first calls of a connection and a generic one after them.
CREATE FUNCTION pg_temp.blocks(q text, mode text, la double precision, ln double precision) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE j json;
BEGIN
  PERFORM set_config('plan_cache_mode', mode, true);
  EXECUTE format('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM public.search_pois_smart(%L, %L, %L, 30000, 10)', q, la, ln) INTO j;
  RETURN (j->0->'Plan'->>'Shared Hit Blocks')::bigint + (j->0->'Plan'->>'Shared Read Blocks')::bigint;
END
$f$;
CREATE FUNCTION pg_temp.ids(q text, mode text, la double precision, ln double precision) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('plan_cache_mode', mode, true);
  RETURN (SELECT string_agg(s.id || ':' || s.match_reason || ':' || s.tricigo_category, ',' ORDER BY s.o)
            FROM public.search_pois_smart(q, la, ln, 30000, 10) WITH ORDINALITY
              AS s(id, name, category, subcategory, tricigo_category, address, municipality, province, latitude, longitude, phone, website,
                   source, is_admin, confidence, distance_m, matched_category, match_reason, matched_alias, display_name, is_landmark, o));
END
$f$;

DO $t$
DECLARE
  v_pages  bigint := (SELECT pg_relation_size('public.cuba_pois') / 8192);
  v_mode   text;
  v_q      text;
  v_blocks bigint;
  v_with   text;
  v_plain  text;
  v_where  record;
BEGIN
  FOREACH v_mode IN ARRAY ARRAY['force_custom_plan', 'force_generic_plan'] LOOP
    FOREACH v_q IN ARRAY ARRAY['hotel', 'museo'] LOOP
      FOR v_where IN SELECT * FROM (VALUES ('Havana', 23.1136::double precision, -82.3666::double precision), ('all Cuba', NULL, NULL)) AS w(what, la, ln) LOOP
        PERFORM pg_temp.blocks(v_q, v_mode, v_where.la, v_where.ln);  -- the first one also reads the catalog
        v_blocks := pg_temp.blocks(v_q, v_mode, v_where.la, v_where.ln);
        IF v_blocks > v_pages / 2 THEN
          INSERT INTO rehearsal._t_fail VALUES (format('B1 "%s" in %s, %s', v_q, v_where.what, v_mode),
            format('reads %s blocks, and the whole table has %s', v_blocks, v_pages));
        END IF;
        -- The same search reading the table from the start to the end: the places and their order are the same.
        v_with := pg_temp.ids(v_q, v_mode, v_where.la, v_where.ln);
        PERFORM set_config('enable_indexscan', 'off', true), set_config('enable_bitmapscan', 'off', true), set_config('enable_indexonlyscan', 'off', true);
        v_plain := pg_temp.ids(v_q, v_mode, v_where.la, v_where.ln);
        PERFORM set_config('enable_indexscan', 'on', true), set_config('enable_bitmapscan', 'on', true), set_config('enable_indexonlyscan', 'on', true);
        IF v_with IS NULL OR v_with IS DISTINCT FROM v_plain OR v_with NOT LIKE '%category_only%' THEN
          INSERT INTO rehearsal._t_fail VALUES (format('B2 "%s" in %s, %s', v_q, v_where.what, v_mode), format('gives %s and should give %s', v_with, v_plain));
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END
$t$;

-- The places that an admin put in another category follow it: the index is of the category that the search uses.
DO $t$
DECLARE v_id bigint;
BEGIN
  SELECT id INTO v_id FROM public.cuba_pois WHERE is_active AND merged_into IS NULL AND id > 1000000 AND category_override IS NULL AND tricigo_category = 'other' ORDER BY id LIMIT 1;
  UPDATE public.cuba_pois SET category_override = 'hotel', is_landmark = true, location = ST_SetSRID(ST_MakePoint(-82.3666, 23.1136), 4326)::geography WHERE id = v_id;
  IF pg_temp.ids('hotel', 'force_generic_plan', 23.1136, -82.3666) NOT LIKE v_id || ':category_only:hotel,%' THEN
    INSERT INTO rehearsal._t_fail VALUES ('B3 a place moved to the category', 'is not the first one');
  END IF;
  UPDATE public.cuba_pois SET is_active = false WHERE id = v_id;
  IF pg_temp.ids('hotel', 'force_generic_plan', 23.1136, -82.3666) LIKE '%' || v_id || ':%' THEN
    INSERT INTO rehearsal._t_fail VALUES ('B4 a place that was turned off', 'still comes out');
  END IF;
END
$t$;
