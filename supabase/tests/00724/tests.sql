-- Checks of the rehearsal of 00724. Each case is one statement, so one transaction: the deferred
-- approval trigger runs when it commits. The checks at the end read the requests the triggers
-- queued (net._calls, the stub of net.http_post) and email_sends.
--   W*: the welcome when the driver sends the application, once per account, never on a return
--       to review, never blocking the application.
--   A*: the approval e-mail, at the commit, with first_approval and the bonus this approval paid.
--   K*: what does not change (rejected and suspended keep their immediate e-mail).
-- Without the migration the W and A cases fail and run.sh none exits 1.

CREATE OR REPLACE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$f$;
CREATE OR REPLACE FUNCTION pg_temp.p(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid
$f$;

-- A user and a driver profile. approved_before: an approval of 2026-10-01 with its first-approval row.
CREATE OR REPLACE FUNCTION pg_temp.driver(n int, p_status text, p_name text DEFAULT 'Conductor Prueba',
                                          p_mailable boolean DEFAULT true, p_approved_before boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  INSERT INTO public.users (id, full_name, email, mailable)
  VALUES (pg_temp.u(n), p_name, 'conductor' || n || '@example.com', p_mailable);
  INSERT INTO public.driver_profiles (id, user_id, status, approved_at)
  VALUES (pg_temp.p(n), pg_temp.u(n), p_status::public.driver_status,
          CASE WHEN p_approved_before THEN timestamptz '2026-10-01 12:00+00' END);
  IF p_approved_before THEN
    INSERT INTO public.driver_first_approvals VALUES (pg_temp.p(n), timestamptz '2026-10-01 12:00+00')
    ON CONFLICT DO NOTHING;
  END IF;
END
$f$;

CREATE OR REPLACE FUNCTION pg_temp.set_status(n int, p_status text) RETURNS void LANGUAGE sql AS $f$
  UPDATE public.driver_profiles SET status = p_status::public.driver_status WHERE id = pg_temp.p(n)
$f$;

-- As ops_set_driver_status: approved_at = now(), then (optionally) the bonus in the same transaction.
CREATE OR REPLACE FUNCTION pg_temp.approve(n int, p_bonus int DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_txn uuid;
BEGIN
  UPDATE public.driver_profiles SET status = 'approved', approved_at = now() WHERE id = pg_temp.p(n);
  IF p_bonus > 0 THEN
    INSERT INTO public.ledger_transactions (idempotency_key, reference_type)
    VALUES ('driver_approval_bonus:' || pg_temp.u(n)::text, 'driver_approval_bonus') RETURNING id INTO v_txn;
    INSERT INTO public.ledger_entries (transaction_id, account_id, amount)
    VALUES (v_txn, gen_random_uuid(), -p_bonus), (v_txn, gen_random_uuid(), p_bonus);
  END IF;
END
$f$;

CREATE OR REPLACE FUNCTION pg_temp.calls(n int, p_template text) RETURNS int LANGUAGE sql AS $f$
  SELECT count(*)::int FROM net._calls
  WHERE body->>'recipient_email' = 'conductor' || n || '@example.com' AND body->>'template' = p_template
$f$;
CREATE OR REPLACE FUNCTION pg_temp.last_body(n int, p_template text) RETURNS jsonb LANGUAGE sql AS $f$
  SELECT body FROM net._calls
  WHERE body->>'recipient_email' = 'conductor' || n || '@example.com' AND body->>'template' = p_template
  ORDER BY id DESC LIMIT 1
$f$;
CREATE OR REPLACE FUNCTION pg_temp.claims(n int) RETURNS int LANGUAGE sql AS $f$
  SELECT count(*)::int FROM public.email_sends WHERE user_id = pg_temp.u(n) AND template = 'driver_welcome'
$f$;
CREATE OR REPLACE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('got %L, want %L', p_got, p_want));
  END IF;
END
$f$;

SELECT pg_temp.driver(1, 'pending_verification', 'Ana Pérez');
SELECT pg_temp.driver(3, 'approved', 'Beto Ruiz', true, true);
SELECT pg_temp.driver(4, 'pending_verification', 'Carla Díaz', false);
SELECT pg_temp.driver(6, 'pending_verification', 'Dani Sosa');
SELECT pg_temp.driver(7, 'pending_verification', NULL);
SELECT pg_temp.driver(11, 'under_review', 'Eva Gómez');
SELECT pg_temp.driver(12, 'under_review', 'Fede León');
SELECT pg_temp.driver(13, 'suspended', 'Gabi Mora', true, true);
SELECT pg_temp.driver(14, 'under_review', 'Hugo Paz');
SELECT pg_temp.driver(15, 'under_review', 'Inés Vega', false);
SELECT pg_temp.driver(16, 'under_review', 'Juan Ríos');
SELECT pg_temp.driver(17, 'under_review', 'Kati Luna');
SELECT pg_temp.driver(18, 'approved', 'Lalo Sanz', true, true);
SELECT pg_temp.driver(19, 'rejected', 'Mara Cruz');
-- A20: approved on 2026-10-01 (its first-approval row) and approved_at cleared since: not a first
-- approval, as ops_set_driver_status decides for the bonus (approved_at NULL and no row).
SELECT pg_temp.driver(20, 'approved', 'Nico Toro', true, true);
UPDATE public.driver_profiles SET status = 'suspended', approved_at = NULL WHERE id = pg_temp.p(20);
-- A13's earlier bonus, paid on the 2026-10-01 approval: not this approval's.
INSERT INTO public.ledger_transactions (idempotency_key, reference_type, created_at)
VALUES ('driver_approval_bonus:' || pg_temp.u(13)::text, 'driver_approval_bonus', timestamptz '2026-10-01 12:00+00');
INSERT INTO public.ledger_entries (transaction_id, account_id, amount)
SELECT id, gen_random_uuid(), 5000 FROM public.ledger_transactions WHERE idempotency_key = 'driver_approval_bonus:' || pg_temp.u(13)::text;

-- W1: the application, with a proven address.
SELECT pg_temp.set_status(1, 'under_review');
-- W2: rejected and sent again: no second welcome.
SELECT pg_temp.set_status(1, 'rejected');
SELECT pg_temp.set_status(1, 'under_review');
-- W3: an approved driver back to review (a vehicle change, 00650): no welcome.
SELECT pg_temp.set_status(3, 'under_review');
-- W4: no proven address: no welcome and no claim; proven later and sent again: the welcome then.
SELECT pg_temp.set_status(4, 'under_review');
SELECT pg_temp.expect('W4 no welcome without a proven address', pg_temp.calls(4, 'driver_welcome')::text, '0');
SELECT pg_temp.expect('W4 no claim without a proven address', pg_temp.claims(4)::text, '0');
UPDATE public.users SET mailable = true WHERE id = pg_temp.u(4);
SELECT pg_temp.set_status(4, 'rejected');
SELECT pg_temp.set_status(4, 'under_review');
-- W6: pg_net fails: the application goes through and the claim is rolled back; the next one sends.
DO $w6$ BEGIN
  PERFORM set_config('rehearsal.http_fail', '1', true);
  PERFORM pg_temp.set_status(6, 'under_review');
END $w6$;
SELECT pg_temp.expect('W6 the application goes through when pg_net fails',
  (SELECT status::text FROM public.driver_profiles WHERE id = pg_temp.p(6)), 'under_review');
SELECT pg_temp.expect('W6 no claim stays when pg_net fails', pg_temp.claims(6)::text, '0');
SELECT pg_temp.set_status(6, 'rejected');
SELECT pg_temp.set_status(6, 'under_review');
-- W7: no name.
SELECT pg_temp.set_status(7, 'under_review');

-- A11: the first approval, and the bonus paid in the same transaction after the status change.
SELECT pg_temp.approve(11, 1000);
-- A12: the first approval without a bonus (no confirmed phone, disabled...).
SELECT pg_temp.approve(12);
-- A13: a re-approval after a suspension; its bonus was paid on the first approval.
SELECT pg_temp.approve(13);
-- A14: approved and suspended in the same transaction: no approval e-mail at the commit.
DO $a14$ BEGIN
  PERFORM pg_temp.approve(14);
  UPDATE public.driver_profiles SET status = 'suspended', suspended_reason = 'Prueba' WHERE id = pg_temp.p(14);
END $a14$;
-- A15: no proven address.
SELECT pg_temp.approve(15);
-- A16: pg_net fails at the commit: the approval stays.
DO $a16$ BEGIN
  PERFORM set_config('rehearsal.http_fail', '1', true);
  PERFORM pg_temp.approve(16);
END $a16$;
-- A17: a direct update that does not touch approved_at (first approval all the same).
SELECT pg_temp.set_status(17, 'approved');
SELECT pg_temp.approve(20);
-- K18: a suspension keeps its immediate e-mail with the reason.
UPDATE public.driver_profiles SET status = 'suspended', suspended_reason = 'Documentos vencidos' WHERE id = pg_temp.p(18);
-- K19: rejected -> approved is a first approval (never approved before).
SELECT pg_temp.approve(19);

-- W5: two deleted drivers' welcome rows, both moved to the anonymous user, do not collide.
DO $w5$ BEGIN
  INSERT INTO public.email_sends (user_id, template) VALUES
    ('00000000-0000-0000-0000-000000000099', 'driver_welcome'),
    ('00000000-0000-0000-0000-000000000099', 'driver_welcome');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES ('W5 anonymized welcome rows do not collide', SQLERRM);
END $w5$;
-- W8: the claim is unique per account.
DO $w8$ BEGIN
  INSERT INTO public.email_sends (user_id, template) VALUES (pg_temp.u(1), 'driver_welcome');
  INSERT INTO rehearsal._t_fail VALUES ('W8 a second welcome claim for one account is refused', NULL);
EXCEPTION WHEN unique_violation THEN NULL;
END $w8$;

-- Checks.
SELECT pg_temp.expect('W1 one welcome', pg_temp.calls(1, 'driver_welcome')::text, '1');
SELECT pg_temp.expect('W1 claim', pg_temp.claims(1)::text, '1');
SELECT pg_temp.expect('W1 name', pg_temp.last_body(1, 'driver_welcome')->'data'->>'full_name', 'Ana Pérez');
SELECT pg_temp.expect('W1 no subject (the template has it)', (pg_temp.last_body(1, 'driver_welcome') ? 'subject')::text, 'false');
SELECT pg_temp.expect('W1 send-email url', (SELECT url FROM net._calls WHERE body->>'template' = 'driver_welcome' ORDER BY id LIMIT 1),
  'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email');
SELECT pg_temp.expect('W1 service key', (SELECT headers->>'Authorization' FROM net._calls WHERE body->>'template' = 'driver_welcome' ORDER BY id LIMIT 1),
  'Bearer rehearsal-key');
SELECT pg_temp.expect('W3 no welcome on a return to review', pg_temp.calls(3, 'driver_welcome')::text, '0');
SELECT pg_temp.expect('W3 no claim on a return to review', pg_temp.claims(3)::text, '0');
SELECT pg_temp.expect('W4 welcome once proven', pg_temp.calls(4, 'driver_welcome')::text, '1');
SELECT pg_temp.expect('W6 welcome on the next application', pg_temp.calls(6, 'driver_welcome')::text, '1');
SELECT pg_temp.expect('W6 claim after the next application', pg_temp.claims(6)::text, '1');
SELECT pg_temp.expect('W7 empty name', pg_temp.last_body(7, 'driver_welcome')->'data'->>'full_name', '');

SELECT pg_temp.expect('A11 one approval e-mail', pg_temp.calls(11, 'driver_approved')::text, '1');
SELECT pg_temp.expect('A11 first approval', pg_temp.last_body(11, 'driver_approved')->'data'->>'first_approval', 'true');
SELECT pg_temp.expect('A11 bonus', pg_temp.last_body(11, 'driver_approved')->'data'->>'bonus_cup', '1000');
SELECT pg_temp.expect('A11 name', pg_temp.last_body(11, 'driver_approved')->'data'->>'full_name', 'Eva Gómez');
SELECT pg_temp.expect('A11 no welcome on approval', pg_temp.calls(11, 'driver_welcome')::text, '0');
SELECT pg_temp.expect('A12 one approval e-mail', pg_temp.calls(12, 'driver_approved')::text, '1');
SELECT pg_temp.expect('A12 first approval', pg_temp.last_body(12, 'driver_approved')->'data'->>'first_approval', 'true');
SELECT pg_temp.expect('A12 no bonus', pg_temp.last_body(12, 'driver_approved')->'data'->>'bonus_cup', '0');
SELECT pg_temp.expect('A13 one approval e-mail', pg_temp.calls(13, 'driver_approved')::text, '1');
SELECT pg_temp.expect('A13 re-approval', pg_temp.last_body(13, 'driver_approved')->'data'->>'first_approval', 'false');
SELECT pg_temp.expect('A13 an earlier bonus is not this approval''s', pg_temp.last_body(13, 'driver_approved')->'data'->>'bonus_cup', '0');
SELECT pg_temp.expect('A14 no approval e-mail when no longer approved', pg_temp.calls(14, 'driver_approved')::text, '0');
SELECT pg_temp.expect('A14 the suspension e-mail', pg_temp.calls(14, 'driver_suspended')::text, '1');
SELECT pg_temp.expect('A15 no approval e-mail without a proven address', pg_temp.calls(15, 'driver_approved')::text, '0');
SELECT pg_temp.expect('A16 the approval stays when pg_net fails',
  (SELECT status::text FROM public.driver_profiles WHERE id = pg_temp.p(16)), 'approved');
SELECT pg_temp.expect('A16 no e-mail when pg_net fails', pg_temp.calls(16, 'driver_approved')::text, '0');
SELECT pg_temp.expect('A17 one approval e-mail', pg_temp.calls(17, 'driver_approved')::text, '1');
SELECT pg_temp.expect('A17 first approval', pg_temp.last_body(17, 'driver_approved')->'data'->>'first_approval', 'true');
SELECT pg_temp.expect('A20 approved before, approved_at cleared: a re-approval',
  pg_temp.last_body(20, 'driver_approved')->'data'->>'first_approval', 'false');
SELECT pg_temp.expect('K19 first approval after a rejection', pg_temp.last_body(19, 'driver_approved')->'data'->>'first_approval', 'true');

SELECT pg_temp.expect('K18 suspension e-mail', pg_temp.calls(18, 'driver_suspended')::text, '1');
SELECT pg_temp.expect('K18 suspension reason', pg_temp.last_body(18, 'driver_suspended')->'data'->>'reason', 'Documentos vencidos');
SELECT pg_temp.expect('K18 suspension subject', pg_temp.last_body(18, 'driver_suspended')->>'subject', 'Tu cuenta TriciGo Conductor fue suspendida');
SELECT pg_temp.expect('K1 rejection e-mail', pg_temp.calls(1, 'driver_rejected')::text, '1');
SELECT pg_temp.expect('K1 rejection subject', pg_temp.last_body(1, 'driver_rejected')->>'subject', 'Tu solicitud TriciGo Conductor — actualización');
