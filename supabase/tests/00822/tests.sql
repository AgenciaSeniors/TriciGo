-- Rehearsal checks of 00822. Each writes what does not hold in rehearsal._t_fail.
CREATE FUNCTION rehearsal.chk(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $f$;
GRANT EXECUTE ON FUNCTION rehearsal.chk(text, boolean, text) TO PUBLIC;

-- Act as a signed-in person, as PostgREST does.
CREATE FUNCTION rehearsal.act_as(p_user uuid) RETURNS void LANGUAGE sql
AS $f$ SELECT set_config('request.jwt.claim.sub', COALESCE(p_user::text, ''), false) $f$;
GRANT EXECUTE ON FUNCTION rehearsal.act_as(uuid) TO PUBLIC;

-- What get_my_driver_rejection_reason answers, or why it could not be asked.
CREATE FUNCTION rehearsal.my_reason() RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  EXECUTE 'SELECT public.get_my_driver_rejection_reason()' INTO v;
  RETURN COALESCE(v, '(null)');
EXCEPTION WHEN undefined_function THEN RETURN '(no function)';
          WHEN insufficient_privilege THEN RETURN '(denied)';
END
$f$;
GRANT EXECUTE ON FUNCTION rehearsal.my_reason() TO PUBLIC;

INSERT INTO public.users (id, full_name, email, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'Op', 'op@example.invalid', 'operator'),
  ('00000000-0000-0000-0000-0000000000b1', 'Ana', 'ana@example.invalid', 'customer'),
  ('00000000-0000-0000-0000-0000000000b2', 'Beto', 'beto@example.invalid', 'customer'),
  ('00000000-0000-0000-0000-0000000000b3', 'Eva', 'eva@example.invalid', 'driver'),
  ('00000000-0000-0000-0000-0000000000b4', 'Rosa', 'rosa@example.invalid', 'customer');
INSERT INTO public.driver_profiles (id, user_id, status) VALUES
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000b1', 'under_review'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000b2', 'under_review'),
  ('00000000-0000-0000-0000-0000000000d3', '00000000-0000-0000-0000-0000000000b3', 'approved');

-- T1, T2: the panel rejects Ana, and in the same transaction something else rejects Beto.
BEGIN;
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000a1');
SET LOCAL ROLE authenticated;
SELECT rehearsal.chk('T0 the panel rejects',
  public.ops_set_driver_status('00000000-0000-0000-0000-0000000000d1', 'rejected', 'under_review', '  La licencia está vencida  ') ->> 'success' = 'true');
RESET ROLE;
UPDATE public.driver_profiles SET status = 'rejected' WHERE id = '00000000-0000-0000-0000-0000000000d2';
COMMIT;
SELECT rehearsal.chk('T1 the e-mail of a rejection carries the reason, as written',
  (SELECT body #>> '{data,reason}' FROM net._calls WHERE body ->> 'recipient_email' = 'ana@example.invalid') = 'La licencia está vencida',
  (SELECT body::text FROM net._calls WHERE body ->> 'recipient_email' = 'ana@example.invalid'));
SELECT rehearsal.chk('T1b it is still the rejection template, once',
  (SELECT count(*) = 1 AND bool_and(body ->> 'template' = 'driver_rejected') FROM net._calls WHERE body ->> 'recipient_email' = 'ana@example.invalid'));
SELECT rehearsal.chk('T2 a rejection written any other way has no reason, not the previous one',
  (SELECT body #>> '{data,reason}' FROM net._calls WHERE body ->> 'recipient_email' = 'beto@example.invalid') = '',
  (SELECT body::text FROM net._calls WHERE body ->> 'recipient_email' = 'beto@example.invalid'));
SELECT rehearsal.chk('T3 the action keeps its reason and who did it',
  (SELECT count(*) = 1 FROM public.admin_actions WHERE action = 'reject_driver' AND reason = 'La licencia está vencida'
     AND admin_id = '00000000-0000-0000-0000-0000000000a1' AND target_id = '00000000-0000-0000-0000-0000000000d1'));

-- T4: a suspension still says its own reason.
BEGIN;
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000a1');
SET LOCAL ROLE authenticated;
SELECT public.ops_set_driver_status('00000000-0000-0000-0000-0000000000d3', 'suspended', 'approved', 'Quejas repetidas') IS NOT NULL;
RESET ROLE;
COMMIT;
SELECT rehearsal.chk('T4 a suspension keeps its reason',
  (SELECT body ->> 'template' = 'driver_suspended' AND body #>> '{data,reason}' = 'Quejas repetidas'
     FROM net._calls WHERE body ->> 'recipient_email' = 'eva@example.invalid'));

-- Newer rows of the same id in the same table: only the reason of a rejection of the application is for her.
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'log_driver_outreach', 'driver_profile', '00000000-0000-0000-0000-0000000000d1', 'INTERNAL: outreach', clock_timestamp() + interval '1 minute'),
  ('00000000-0000-0000-0000-0000000000a1', 'reject_driver', 'something_else', '00000000-0000-0000-0000-0000000000d1', 'INTERNAL: another type', clock_timestamp() + interval '2 minutes');

-- T5 to T9: who reads the reason in the app.
SET ROLE authenticated;
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000b1');
SELECT rehearsal.chk('T5 the applicant reads the reason of the rejection', rehearsal.my_reason() = 'La licencia está vencida', rehearsal.my_reason());
SELECT rehearsal.chk('T5b and still not the table of the actions', (SELECT count(*) = 0 FROM public.admin_actions));
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000b2');
SELECT rehearsal.chk('T6 rejected without a reason: nothing, and not the reason of another person', rehearsal.my_reason() = '(null)', rehearsal.my_reason());
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000b4');
SELECT rehearsal.chk('T7 a person without an application: nothing', rehearsal.my_reason() = '(null)', rehearsal.my_reason());
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000a1');
SELECT rehearsal.chk('T8 the operator does not get the reason of a driver from it', rehearsal.my_reason() = '(null)', rehearsal.my_reason());
SELECT rehearsal.act_as(NULL);
SELECT rehearsal.chk('T9 without a session: nothing', rehearsal.my_reason() = '(null)', rehearsal.my_reason());
RESET ROLE;
SET ROLE anon;
SELECT rehearsal.chk('T9b anon cannot run it', rehearsal.my_reason() = '(denied)', rehearsal.my_reason());
RESET ROLE;

-- T10: rejected again after a new review, the last reason counts. Back in review, there is none.
UPDATE public.admin_actions SET created_at = now() - interval '1 day' WHERE action = 'reject_driver';
UPDATE public.driver_profiles SET status = 'under_review' WHERE id = '00000000-0000-0000-0000-0000000000d1';
SET ROLE authenticated;
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000b1');
SELECT rehearsal.chk('T10 back in review: nothing', rehearsal.my_reason() = '(null)', rehearsal.my_reason());
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000a1');
SELECT rehearsal.chk('T10a the panel rejects again',
  public.ops_set_driver_status('00000000-0000-0000-0000-0000000000d1', 'rejected', 'under_review', 'Falta la circulación') ->> 'success' = 'true');
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000b1');
SELECT rehearsal.chk('T10b the last reason', rehearsal.my_reason() = 'Falta la circulación', rehearsal.my_reason());
RESET ROLE;

-- T11: the refusals of the panel did not change.
SET ROLE authenticated;
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000a1');
SELECT rehearsal.chk('T11 a rejection still needs a reason',
  public.ops_set_driver_status('00000000-0000-0000-0000-0000000000d2', 'rejected', 'rejected', '  ') ->> 'error' = 'reason_required');
SELECT rehearsal.act_as('00000000-0000-0000-0000-0000000000b1');
SELECT rehearsal.chk('T11b an applicant still cannot decide',
  public.ops_set_driver_status('00000000-0000-0000-0000-0000000000d2', 'approved', 'rejected', NULL) ->> 'error' = 'forbidden');
RESET ROLE;

-- T12: the objects.
SELECT rehearsal.chk('T12 the new function: SECURITY DEFINER, empty search_path, owned by postgres, no carriage return',
  COALESCE((SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] AND pg_get_userbyid(p.proowner) = 'postgres' AND position(chr(13) IN p.prosrc) = 0
     FROM pg_proc p WHERE p.oid = to_regprocedure('public.get_my_driver_rejection_reason()')), false));
SELECT rehearsal.chk('T12b the patched functions have no carriage return',
  (SELECT bool_and(position(chr(13) IN p.prosrc) = 0) FROM pg_proc p WHERE p.proname IN ('ops_set_driver_status', 'send_driver_status_email')));
