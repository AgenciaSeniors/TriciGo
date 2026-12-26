-- rehearsal.t() runs one or more statements (separated by ' ;; ') as somebody, undoes them all, and
-- compares the last value they gave, or 'sqlstate:detail' if one failed.
--   AS <uuid>   the rest runs as that person
--   SU <sql>    runs as the superuser and nobody's session: what time or another part of the system does
--   {id}        the first value the statements gave
CREATE OR REPLACE FUNCTION rehearsal.t(p_name text, p_uid text, p_role text, p_sql text, p_want text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_got text; v_id text; v_detail text; v_stmt text; v_who text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(p_uid, ''), true);
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    FOREACH v_stmt IN ARRAY string_to_array(p_sql, ' ;; ') LOOP
      v_stmt := replace(v_stmt, '{id}', COALESCE(v_id, ''));
      IF v_stmt LIKE 'AS %' THEN
        PERFORM set_config('request.jwt.claim.sub', substr(v_stmt, 4), true);
      ELSIF v_stmt LIKE 'SU %' THEN
        v_who := current_setting('request.jwt.claim.sub', true);
        PERFORM set_config('request.jwt.claim.sub', '', true);
        RESET ROLE;
        EXECUTE substr(v_stmt, 4);
        PERFORM set_config('request.jwt.claim.sub', v_who, true);
        IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
      ELSE
        EXECUTE v_stmt INTO v_got;
        v_id := COALESCE(v_id, v_got);
      END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = COALESCE(v_got, '<null>');
  EXCEPTION WHEN SQLSTATE 'P0099' THEN v_got := SQLERRM;
    WHEN OTHERS THEN GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
      v_got := SQLSTATE || ':' || COALESCE(NULLIF(v_detail, ''), SQLERRM);
  END;
  IF v_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, v_got));
  END IF;
END $f$;
GRANT EXECUTE ON FUNCTION rehearsal.t(text, text, text, text, text) TO PUBLIC;
