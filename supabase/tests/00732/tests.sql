-- Checks of 00732. A failed check inserts a row into rehearsal._t_fail (run.sh prints them).
-- Clients act through SET LOCAL ROLE authenticated and a JWT subject, as PostgREST does; each case
-- commits, so the pushes it queued (rehearsal_http, the cron_http_post stand-in) can be read after.
SET client_min_messages = error;

CREATE FUNCTION rehearsal.expect(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO rehearsal._t_fail (name, detail) SELECT p_name, p_detail WHERE p_ok IS NOT TRUE;
$$;
-- The pushes queued for a ticket with a label.
CREATE FUNCTION rehearsal.pushes(p_label text, p_ticket text) RETURNS SETOF public.rehearsal_http
LANGUAGE sql AS $$
  SELECT * FROM public.rehearsal_http h WHERE h.label = p_label AND h.body->'data'->>'ticket_id' = p_ticket ORDER BY h.id;
$$;
CREATE FUNCTION rehearsal.recipients(p_body jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(x, ',' ORDER BY x) FROM jsonb_array_elements_text(p_body->'user_ids') x;
$$;

INSERT INTO public.users (id, role, is_active, is_test, full_name) VALUES
  ('a7320000-0000-4000-8000-000000000001', 'customer', true, false, 'María Pérez'),
  ('a7320000-0000-4000-8000-000000000002', 'customer', true, false, 'Juan Gómez Ruiz'),
  ('a7320000-0000-4000-8000-000000000003', 'customer', true, true, 'QA Pasajero'),
  ('a7320000-0000-4000-8000-000000000004', 'operator', true, false, 'Ana Operadora'),
  ('a7320000-0000-4000-8000-000000000005', 'admin', true, false, 'Admin Uno'),
  ('a7320000-0000-4000-8000-000000000006', 'super_admin', true, false, 'Super Admin'),
  ('a7320000-0000-4000-8000-000000000007', 'marketing', true, false, 'Mar Keting'),
  ('a7320000-0000-4000-8000-000000000008', 'operator', false, false, 'Operador Bloqueado'),
  ('a7320000-0000-4000-8000-000000000009', 'customer', true, false, 'Luis Díaz'),
  ('a7320000-0000-4000-8000-00000000000a', 'customer', true, false, 'Rosa Vega'),
  ('a7320000-0000-4000-8000-00000000000c', 'customer', true, false, NULL),
  ('a7320000-0000-4000-8000-00000000000d', 'customer', true, false, 'Pedro Sin Chofer'),
  -- The platform account (…0001) that signs the apology: blocked since 00604, never a recipient.
  ('00000000-0000-0000-0000-000000000001', 'admin', false, false, 'TriciGo');

-- ── 1. A new ticket from the app ─────────────────────────────
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000001', true);
-- The client sends a status of its own: the BEFORE guard still makes it open.
INSERT INTO public.support_tickets (id, user_id, category, subject, status)
VALUES ('c7320000-0000-4000-8000-000000000001', 'a7320000-0000-4000-8000-000000000001', 'other', 'PRUEBA QA ignorar', 'resolved');
COMMIT;

SELECT rehearsal.expect('1a the ticket is created, open (the guard still runs)',
  (SELECT status FROM public.support_tickets WHERE id = 'c7320000-0000-4000-8000-000000000001') = 'open');
SELECT rehearsal.expect('1b a new ticket queues exactly one staff push',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000001')) = 1,
  (SELECT count(*)::text FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000001')));
SELECT rehearsal.expect('1c to the active admins, super admins and operators only',
  rehearsal.recipients(h.body) = 'a7320000-0000-4000-8000-000000000004,a7320000-0000-4000-8000-000000000005,a7320000-0000-4000-8000-000000000006',
  rehearsal.recipients(h.body))
FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000001') h;
SELECT rehearsal.expect('1d title, body and category',
  h.body->>'title' = 'Ticket nuevo · Otro · María P.' AND h.body->>'body' = 'PRUEBA QA ignorar'
    AND h.body->>'category' = 'system',
  h.body::text)
FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000001') h;
SELECT rehearsal.expect('1e the push opens the ticket in the panel',
  h.body->'data' = jsonb_build_object('event', 'support_ticket_staff',
                                      'ticket_id', 'c7320000-0000-4000-8000-000000000001',
                                      'url', 'https://admin.tricigo.com/support?ticket=c7320000-0000-4000-8000-000000000001'),
  (h.body->'data')::text)
FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000001') h;
-- The header reads go in parentheses: the cross-review runner masks what follows a quoted
-- header name and an equals sign, and its reviewer saw these two checks with the values hidden.
SELECT rehearsal.expect('1f through send-push with the service key',
  h.url = 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push'
    AND (h.headers->>'Authorization') = 'Bearer svc-key' AND (h.headers->>'apikey') = 'svc-key',
  h.url)
FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000001') h;

-- A second ticket of the same person within the minute: one alert per person per minute.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000001', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000002', 'a7320000-0000-4000-8000-000000000001', 'app_bug', 'Otra cosa');
COMMIT;
SELECT rehearsal.expect('1g a second ticket within the minute is created and not pushed again',
  EXISTS (SELECT 1 FROM public.support_tickets WHERE id = 'c7320000-0000-4000-8000-000000000002')
  AND NOT EXISTS (SELECT 1 FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000002')));

-- A test account, a category with its label, and a person without a name.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000003', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000004', 'a7320000-0000-4000-8000-000000000003', 'payment_issue', 'Me cobraron dos veces');
COMMIT;
SELECT rehearsal.expect('1h a test account''s ticket says [Prueba]',
  h.body->>'title' = '[Prueba] Ticket nuevo · Pago · QA P.', h.body->>'title')
FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000004') h;
SELECT rehearsal.expect('1h a test account''s ticket is pushed',
  EXISTS (SELECT 1 FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000004')));

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-00000000000c', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000007', 'a7320000-0000-4000-8000-00000000000c', 'account_issue', 'No puedo entrar');
COMMIT;
SELECT rehearsal.expect('1i a person without a name',
  (SELECT h.body->>'title' FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000007') h)
    = 'Ticket nuevo · Cuenta · Usuario sin nombre',
  (SELECT h.body->>'title' FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000007') h));

-- An operator's own ticket: everyone else is told, not her.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000008', 'a7320000-0000-4000-8000-000000000004', 'other', 'Mi propio ticket');
COMMIT;
SELECT rehearsal.expect('1j the owner is never among the recipients',
  (SELECT rehearsal.recipients(h.body) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000008') h)
    = 'a7320000-0000-4000-8000-000000000005,a7320000-0000-4000-8000-000000000006',
  (SELECT rehearsal.recipients(h.body) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000008') h));

-- ── 2. Messages on a ticket ──────────────────────────────────
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000002', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000003', 'a7320000-0000-4000-8000-000000000002', 'ride_issue', 'El conductor no llegó');
COMMIT;
DELETE FROM public.rate_limits;   -- the minute after the ticket
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000002', true);
INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin)
VALUES ('c7320000-0000-4000-8000-000000000003', 'a7320000-0000-4000-8000-000000000002', 'Fue ayer a las 8', true);
COMMIT;
SELECT rehearsal.expect('2a the ticket was pushed once when created',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000003') h
    WHERE h.body->>'title' = 'Ticket nuevo · Viaje · Juan G.') = 1);
SELECT rehearsal.expect('2b the owner''s message is pushed to the staff (the guard made it is_admin = false)',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000003') h
    WHERE h.body->>'title' = 'Mensaje en un ticket · Juan G.' AND h.body->>'body' = 'Fue ayer a las 8') = 1,
  (SELECT string_agg(h.body->>'title', ' | ') FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000003') h));

DELETE FROM public.rate_limits;
-- Support's answer written straight to the table (marketing's direct insert, 00663): no staff push.
INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin)
VALUES ('c7320000-0000-4000-8000-000000000003', 'a7320000-0000-4000-8000-000000000007', 'Respuesta de soporte', true);
-- Someone else's message that is not support's: no staff push.
INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin)
VALUES ('c7320000-0000-4000-8000-000000000003', 'a7320000-0000-4000-8000-000000000005', 'Nota de otro', false);
SELECT rehearsal.expect('2c support''s messages and other people''s tell nobody',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000003')) = 2,
  (SELECT count(*)::text FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-000000000003')));

-- ── 2b. A ticket the server opens: the missed-ride apology (00681) ─
-- The cron runs grant_missed_ride_apologies as its owner, with no JWT: one waiting_user ticket per
-- person, up to 50 a minute, and support's message in it. None of that tells the team; the person's
-- answer in the ticket does.
DELETE FROM public.rate_limits;
BEGIN;
SET LOCAL ROLE postgres;
SELECT set_config('request.jwt.claim.sub', '', true);
INSERT INTO public.support_tickets (id, user_id, ride_id, category, subject, status, priority)
VALUES ('c7320000-0000-4000-8000-00000000000d', 'a7320000-0000-4000-8000-00000000000d', NULL, 'ride_issue',
        'Disculpa por tu viaje sin chofer', 'waiting_user', 'low');
INSERT INTO public.ticket_messages (ticket_id, sender_id, message, is_admin)
VALUES ('c7320000-0000-4000-8000-00000000000d', '00000000-0000-0000-0000-000000000001',
        'Hola Pedro, sentimos que no encontraras chofer para tu viaje.', true);
COMMIT;
SELECT rehearsal.expect('2d the apology ticket and its message tell nobody',
  EXISTS (SELECT 1 FROM public.support_tickets WHERE id = 'c7320000-0000-4000-8000-00000000000d' AND status = 'waiting_user')
  AND NOT EXISTS (SELECT 1 FROM public.rehearsal_http h WHERE h.body->'data'->>'ticket_id' = 'c7320000-0000-4000-8000-00000000000d'),
  (SELECT string_agg(h.label || ' ' || (h.body->>'title'), ' | ') FROM public.rehearsal_http h
    WHERE h.body->'data'->>'ticket_id' = 'c7320000-0000-4000-8000-00000000000d'));
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-00000000000d', true);
INSERT INTO public.ticket_messages (ticket_id, sender_id, message)
VALUES ('c7320000-0000-4000-8000-00000000000d', 'a7320000-0000-4000-8000-00000000000d', 'Gracias, ¿cuándo se aplica?');
COMMIT;
SELECT rehearsal.expect('2e the person''s answer in the apology ticket tells the team',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-00000000000d') h
    WHERE h.body->>'title' = 'Mensaje en un ticket · Pedro S.' AND h.body->>'body' = 'Gracias, ¿cuándo se aplica?'
      AND rehearsal.recipients(h.body) = 'a7320000-0000-4000-8000-000000000004,a7320000-0000-4000-8000-000000000005,a7320000-0000-4000-8000-000000000006') = 1,
  (SELECT string_agg(rehearsal.recipients(h.body), ' | ') FROM rehearsal.pushes('support-ticket-staff-alert', 'c7320000-0000-4000-8000-00000000000d') h));

-- ── 3. Support answers ───────────────────────────────────────
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
CREATE TEMP TABLE r3 ON COMMIT DROP AS
  SELECT public.ops_reply_ticket('c7320000-0000-4000-8000-000000000001', 'Hola, ya lo estamos revisando.') AS r;
SELECT rehearsal.expect('3a the reply still succeeds and moves the ticket to in_progress',
  (SELECT r->>'success' = 'true' AND r->>'status' = 'in_progress' FROM r3), (SELECT r::text FROM r3));
COMMIT;
SELECT rehearsal.expect('3b the answer pushes the ticket''s owner once',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001')) = 1,
  (SELECT count(*)::text FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001')));
SELECT rehearsal.expect('3c to the owner, with the answer, no category, opening the ticket',
  rehearsal.recipients(h.body) = 'a7320000-0000-4000-8000-000000000001'
    AND h.body->>'title' = 'Soporte respondió tu ticket'
    AND h.body->>'body' = 'Hola, ya lo estamos revisando.'
    AND NOT (h.body ? 'category')
    AND h.body->'data' = jsonb_build_object('type', 'support_ticket', 'ticket_id', 'c7320000-0000-4000-8000-000000000001')
    AND (h.headers->>'Authorization') = 'Bearer svc-key',
  h.body::text)
FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001') h;

-- A long answer is cut at 140 characters, with an ellipsis.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
SELECT public.ops_reply_ticket('c7320000-0000-4000-8000-000000000003', repeat('a', 200));
COMMIT;
SELECT rehearsal.expect('3d a long answer is cut at 140 characters',
  (SELECT h.body->>'body' FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000003') h)
    = repeat('a', 139) || chr(8230),
  (SELECT length(h.body->>'body')::text FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000003') h));

-- Refusals send nothing: her own ticket, an empty message, a passenger.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
SELECT public.ops_reply_ticket('c7320000-0000-4000-8000-000000000008', 'Me respondo a mí');
SELECT public.ops_reply_ticket('c7320000-0000-4000-8000-000000000002', '   ');
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000009', true);
SELECT public.ops_reply_ticket('c7320000-0000-4000-8000-000000000002', 'No soy soporte');
COMMIT;
SELECT rehearsal.expect('3e a refused reply pushes nobody',
  NOT EXISTS (SELECT 1 FROM public.rehearsal_http h WHERE h.label = 'support-ticket-user-notice'
                AND h.body->'data'->>'ticket_id' IN ('c7320000-0000-4000-8000-000000000008', 'c7320000-0000-4000-8000-000000000002')));

-- ── 4. Support changes the status ────────────────────────────
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
CREATE TEMP TABLE r4 ON COMMIT DROP AS
  SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000001', 'resolved', 'in_progress') AS r;
SELECT rehearsal.expect('4a the change still succeeds', (SELECT r->>'success' = 'true' FROM r4), (SELECT r::text FROM r4));
COMMIT;
SELECT rehearsal.expect('4b a status change pushes the owner, opening the ticket',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001') h
    WHERE rehearsal.recipients(h.body) = 'a7320000-0000-4000-8000-000000000001'
      AND h.body->>'title' = 'Soporte TriciGo' AND h.body->>'body' = 'Resolvimos tu ticket: PRUEBA QA ignorar'
      AND NOT (h.body ? 'category')
      AND h.body->'data' = jsonb_build_object('type', 'support_ticket', 'ticket_id', 'c7320000-0000-4000-8000-000000000001')) = 1,
  (SELECT string_agg(h.body->>'body', ' | ') FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001') h));

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
-- Unchanged status, a stale expected status, her own ticket: success or refusal, no push.
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000001', 'resolved', 'resolved');
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000001', 'closed', 'open');
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000008', 'closed', 'open');
-- Each status has its own words.
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000003', 'waiting_user', 'in_progress');
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000004', 'in_progress', 'open');
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000007', 'closed', 'open');
SELECT public.ops_update_ticket('c7320000-0000-4000-8000-000000000007', 'open', 'closed');
COMMIT;
SELECT rehearsal.expect('4c an unchanged or refused status change pushes nobody',
  (SELECT count(*) FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001')) = 2
  AND NOT EXISTS (SELECT 1 FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000008')),
  (SELECT count(*)::text FROM rehearsal.pushes('support-ticket-user-notice', 'c7320000-0000-4000-8000-000000000001')));
SELECT rehearsal.expect('4d the words of each status',
  (SELECT string_agg(h.body->>'body', ' | ' ORDER BY h.id) FROM public.rehearsal_http h
    WHERE h.label = 'support-ticket-user-notice' AND h.body->>'title' = 'Soporte TriciGo'
      AND h.body->'data'->>'ticket_id' <> 'c7320000-0000-4000-8000-000000000001')
  = 'Necesitamos tu respuesta en tu ticket: El conductor no llegó | Estamos revisando tu ticket: Me cobraron dos veces'
    || ' | Cerramos tu ticket: No puedo entrar | Reabrimos tu ticket: No puedo entrar',
  (SELECT string_agg(h.body->>'body', ' | ' ORDER BY h.id) FROM public.rehearsal_http h
    WHERE h.label = 'support-ticket-user-notice' AND h.body->>'title' = 'Soporte TriciGo'
      AND h.body->'data'->>'ticket_id' <> 'c7320000-0000-4000-8000-000000000001'));

-- ── 5. A push that fails never fails the ticket or the answer ─
DELETE FROM public.rate_limits;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('rehearsal.http_fail', '1', true);
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000009', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000005', 'a7320000-0000-4000-8000-000000000009', 'other', 'Falla el envío');
COMMIT;
SELECT rehearsal.expect('5a the ticket is created when the HTTP call fails',
  EXISTS (SELECT 1 FROM public.support_tickets WHERE id = 'c7320000-0000-4000-8000-000000000005'));
SELECT rehearsal.expect('5b and the failure is logged',
  EXISTS (SELECT 1 FROM public.rpc_attempt_log
          WHERE rpc_name = '_support_ticket_staff_alert' AND target_id = 'c7320000-0000-4000-8000-000000000005'
            AND outcome = 'push_failed' AND metadata->>'label' = 'support-ticket-staff-alert'
            AND metadata->>'error' LIKE '%HTTP call failed%'));

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('rehearsal.service_key', '', true);
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-00000000000a', true);
INSERT INTO public.support_tickets (id, user_id, category, subject)
VALUES ('c7320000-0000-4000-8000-000000000006', 'a7320000-0000-4000-8000-00000000000a', 'other', 'Sin clave');
COMMIT;
SELECT rehearsal.expect('5c without the service key the ticket is created and the miss logged',
  EXISTS (SELECT 1 FROM public.support_tickets WHERE id = 'c7320000-0000-4000-8000-000000000006')
  AND EXISTS (SELECT 1 FROM public.rpc_attempt_log
              WHERE rpc_name = '_support_ticket_staff_alert' AND target_id = 'c7320000-0000-4000-8000-000000000006'
                AND outcome = 'push_failed' AND metadata->>'error' = 'no service role key'));

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('rehearsal.http_fail', '1', true);
SELECT set_config('request.jwt.claim.sub', 'a7320000-0000-4000-8000-000000000004', true);
CREATE TEMP TABLE r5 ON COMMIT DROP AS
  SELECT public.ops_reply_ticket('c7320000-0000-4000-8000-000000000005', 'Te respondemos igual') AS r;
SELECT rehearsal.expect('5d the answer succeeds when its push fails', (SELECT r->>'success' = 'true' FROM r5), (SELECT r::text FROM r5));
COMMIT;
SELECT rehearsal.expect('5e the answer is saved and the push failure logged',
  EXISTS (SELECT 1 FROM public.ticket_messages WHERE ticket_id = 'c7320000-0000-4000-8000-000000000005' AND message = 'Te respondemos igual' AND is_admin)
  AND EXISTS (SELECT 1 FROM public.rpc_attempt_log
              WHERE rpc_name = 'ops_reply_ticket' AND target_id = 'c7320000-0000-4000-8000-000000000005'
                AND outcome = 'push_failed' AND metadata->>'label' = 'support-ticket-user-notice'));

-- ── 6. Nobody calls the new functions directly ───────────────
SELECT rehearsal.expect('6a the two new functions exist',
  to_regprocedure('public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)') IS NOT NULL
  AND to_regprocedure('public._support_ticket_staff_alert()') IS NOT NULL);
SELECT rehearsal.expect('6b no client or service_role may execute them',
  NOT coalesce(has_function_privilege(r.rolname, to_regprocedure(f.fn), 'EXECUTE'), true), r.rolname || ' ' || f.fn)
FROM (VALUES ('public._support_ticket_push(text,text,uuid,uuid[],text,text,text,jsonb)'),
             ('public._support_ticket_staff_alert()')) AS f(fn)
CROSS JOIN (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(rolname);
