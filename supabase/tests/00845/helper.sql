-- rehearsal.t() runs statements as somebody (JWT subject and role), undoes them, and compares the first
-- value of the last one, or 'sqlstate:detail' if one failed
-- (the constraint, when one refused it). Several statements go separated by ' ;; ';
-- 'AS <uuid>' makes the rest run as that person.
CREATE OR REPLACE FUNCTION rehearsal.t(p_name text, p_uid text, p_role text, p_sql text, p_want text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_got text; v_detail text; v_constraint text; v_stmt text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid, ''), true);
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    FOREACH v_stmt IN ARRAY string_to_array(p_sql, ' ;; ') LOOP
      IF v_stmt LIKE 'AS %' THEN  -- "AS <uuid>": the rest runs as that person
        PERFORM set_config('request.jwt.claim.sub', substr(v_stmt, 4), true);
      ELSE EXECUTE v_stmt INTO v_got; END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = COALESCE(v_got, '<null>');
  EXCEPTION WHEN SQLSTATE 'P0099' THEN v_got := SQLERRM;
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_constraint = CONSTRAINT_NAME;
      v_got := SQLSTATE || ':' || COALESCE(NULLIF(v_constraint, ''), NULLIF(v_detail, ''), SQLERRM);
  END;
  IF v_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, v_got));
  END IF;
END $f$;
GRANT EXECUTE ON FUNCTION rehearsal.t(text, text, text, text, text) TO PUBLIC;
