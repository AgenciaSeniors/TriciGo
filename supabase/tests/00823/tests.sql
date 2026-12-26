-- Rehearsal checks of 00823. Each writes what does not hold in rehearsal._t_fail.
CREATE FUNCTION rehearsal.chk(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $f$;
GRANT EXECUTE ON FUNCTION rehearsal.chk(text, boolean, text) TO PUBLIC;

-- What marketing-unsubscribe does, as the service role: 'ok', or the SQLSTATE that refused it.
CREATE FUNCTION rehearsal.unsubscribe(p_user uuid, p_source text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE public.users SET marketing_opt_in = false, marketing_opt_in_source = p_source
   WHERE id = p_user AND (marketing_opt_in IS NULL OR marketing_opt_in);
  RETURN 'ok';
EXCEPTION WHEN check_violation THEN RETURN SQLSTATE;
END
$f$;
GRANT EXECUTE ON FUNCTION rehearsal.unsubscribe(uuid, text) TO PUBLIC;
-- Whether a person can have that source (what the app, the web and the signup write). Changes nothing.
CREATE FUNCTION rehearsal.takes(p_source text) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  -- With a new choice: the trigger of 00618 keeps the source of an unchanged one.
  UPDATE public.users SET marketing_opt_in = NOT marketing_opt_in, marketing_opt_in_source = p_source
   WHERE id = '00000000-0000-0000-0000-0000000000a3';
  RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN FOUND THEN 'taken' ELSE 'no row' END;
EXCEPTION WHEN check_violation THEN RETURN false;
          WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM = 'taken';
END
$f$;
GRANT EXECUTE ON FUNCTION rehearsal.takes(text) TO PUBLIC;
CREATE FUNCTION rehearsal.state(p_user uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT concat_ws(':', COALESCE(marketing_opt_in::text, 'null'), COALESCE(marketing_opt_in_source, 'null'), marketing_opt_in_at IS NOT NULL)
    FROM public.users WHERE id = p_user $f$;
GRANT EXECUTE ON FUNCTION rehearsal.state(uuid) TO PUBLIC;

INSERT INTO public.users (id, full_name, marketing_opt_in) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'Said yes at signup', true),
  ('00000000-0000-0000-0000-0000000000a2', 'Never asked', NULL),
  ('00000000-0000-0000-0000-0000000000a3', 'Said no at signup', false);

SET ROLE service_role;
SELECT rehearsal.chk('T1 a person who had said yes leaves from the e-mail',
  rehearsal.unsubscribe('00000000-0000-0000-0000-0000000000a1', 'email_link') = 'ok'
  AND rehearsal.state('00000000-0000-0000-0000-0000000000a1') = 'false:email_link:t',
  rehearsal.state('00000000-0000-0000-0000-0000000000a1'));
SELECT rehearsal.chk('T2 so does one who was never asked',
  rehearsal.unsubscribe('00000000-0000-0000-0000-0000000000a2', 'email_link') = 'ok'
  AND rehearsal.state('00000000-0000-0000-0000-0000000000a2') = 'false:email_link:t',
  rehearsal.state('00000000-0000-0000-0000-0000000000a2'));
SELECT rehearsal.chk('T3 a no given before keeps where it was given',
  rehearsal.unsubscribe('00000000-0000-0000-0000-0000000000a3', 'email_link') = 'ok'
  AND rehearsal.state('00000000-0000-0000-0000-0000000000a3') = 'false:signup:t',
  rehearsal.state('00000000-0000-0000-0000-0000000000a3'));
UPDATE public.users SET marketing_opt_in = true, marketing_opt_in_source = 'settings' WHERE id = '00000000-0000-0000-0000-0000000000a1';
SELECT rehearsal.chk('T4 the person can turn it on again in the settings',
  rehearsal.state('00000000-0000-0000-0000-0000000000a1') = 'true:settings:t', rehearsal.state('00000000-0000-0000-0000-0000000000a1'));
SELECT rehearsal.chk('T4b the three sources of 00618 are still accepted',
  (SELECT bool_and(rehearsal.takes(s)) FROM unnest(ARRAY['signup', 'prompt', 'settings']) AS s));
SELECT rehearsal.chk('T5 any other source is still refused',
  rehearsal.unsubscribe('00000000-0000-0000-0000-0000000000a1', 'other') = '23514');
RESET ROLE;
SELECT rehearsal.chk('T6 one validated constraint with that name',
  (SELECT count(*) = 1 AND bool_and(convalidated) FROM pg_constraint
    WHERE conrelid = 'public.users'::regclass AND conname = 'users_marketing_opt_in_source_chk'));
