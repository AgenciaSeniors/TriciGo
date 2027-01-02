-- Seed for the 00707 rehearsal, on top of the 00649 seed (run.sh loads that one first). Runs as the
-- owner (postgres). full_name is the label the suite prints.
SET ROLE postgres;

INSERT INTO auth.users (id) SELECT ('a0000000-0000-4000-8000-0000000007' || lpad(g::text, 2, '0'))::uuid
FROM generate_series(1, 15) g;

-- An operator (00668): the Segments page is not theirs, and the RPCs must refuse them.
INSERT INTO public.users (id, full_name, role, is_active, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000715', 'ops1', 'operator', true, now() - interval '100 days');

-- All created 100 days ago unless said otherwise, so new_users keeps only 00649's c_new.
-- n_never: never asked; e-mail and phone set, consent given.            -> never_rode
-- t_never: never asked, but a test account.                              -> nothing new
-- m_missed: one request canceled with no driver after 5 min, 3 days ago. -> missed_ride
-- m_quick: canceled after 10 s, 3 days ago (not a missed ride).          -> nothing new
-- m_back: missed 10 days ago, rode 5 days ago.                           -> nothing new
-- m_test: missed, test account.                                          -> nothing new
-- m_drv: a driver who missed a ride as a passenger.                      -> nothing (passengers only)
-- m_blocked: missed, blocked account.                                    -> nothing
-- l_lapsed: completed 40 days ago, nothing since.                        -> lapsed
-- l_recent: completed 40 days ago, asked again (canceled) 5 days ago.    -> nothing new
-- l_onlycancel: only a canceled ride, 40 days ago, never completed.      -> nothing new
-- l_test: lapsed, test account.                                          -> nothing
-- l_disputed: only a disputed ride 40 days ago (a ride taken, as in 00674). -> lapsed
-- n_city: never asked, in Santiago de Cuba.                              -> never_rode
INSERT INTO public.users (id, full_name, role, is_active, is_test, city_id, email, phone, marketing_opt_in, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000701', 'n_never',      'customer', true,  false, 'c1000000-0000-4000-8000-000000000001', 'n@example.com', '+5355500701', true,  now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000702', 't_never',      'customer', true,  true,  NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000703', 'm_missed',     'customer', true,  false, NULL, 'typo@example.com', '+5355500703', false, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000704', 'm_quick',      'customer', true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000705', 'm_back',       'customer', true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000706', 'm_test',       'customer', true,  true,  NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000707', 'm_drv',        'driver',   true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000708', 'm_blocked',    'customer', false, false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000709', 'l_lapsed',     'customer', true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000710', 'l_recent',     'customer', true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000711', 'l_onlycancel', 'customer', true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000712', 'l_test',       'customer', true,  true,  NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000713', 'l_disputed',   'customer', true,  false, NULL, NULL, NULL, NULL, now() - interval '100 days'),
  ('a0000000-0000-4000-8000-000000000714', 'n_city',       'customer', true,  false, 'c1000000-0000-4000-8000-000000000002', NULL, NULL, NULL, now() - interval '90 days');

-- E-mails: n_never's is proven by a link (email_verified_at); n_city's by a Google identity with the
-- same address; m_missed's (typo@example.com) is not proven, so the panel must not carry it.
UPDATE public.users SET email_verified_at = now() - interval '50 days'
 WHERE id = 'a0000000-0000-4000-8000-000000000701';
UPDATE public.users SET email = 'City@Example.com '
 WHERE id = 'a0000000-0000-4000-8000-000000000714';
INSERT INTO auth.identities (user_id, provider, identity_data) VALUES
  ('a0000000-0000-4000-8000-000000000714', 'google', '{"email": "city@example.com", "email_verified": true}');

-- Missed: canceled with no driver, waited past support_alert_after_s (60 s, the fallback: the
-- scaffold's platform_config is empty).
INSERT INTO public.rides (customer_id, status, created_at, canceled_at) VALUES
  ('a0000000-0000-4000-8000-000000000703', 'canceled', now() - interval '3 days', now() - interval '3 days' + interval '5 minutes'),
  ('a0000000-0000-4000-8000-000000000704', 'canceled', now() - interval '3 days', now() - interval '3 days' + interval '10 seconds'),
  ('a0000000-0000-4000-8000-000000000705', 'canceled', now() - interval '10 days', now() - interval '10 days' + interval '5 minutes'),
  ('a0000000-0000-4000-8000-000000000706', 'canceled', now() - interval '3 days', now() - interval '3 days' + interval '5 minutes'),
  ('a0000000-0000-4000-8000-000000000707', 'canceled', now() - interval '3 days', now() - interval '3 days' + interval '5 minutes'),
  ('a0000000-0000-4000-8000-000000000708', 'canceled', now() - interval '3 days', now() - interval '3 days' + interval '5 minutes'),
  ('a0000000-0000-4000-8000-000000000710', 'canceled', now() - interval '5 days', now() - interval '5 days' + interval '5 seconds'),
  ('a0000000-0000-4000-8000-000000000711', 'canceled', now() - interval '40 days', now() - interval '40 days' + interval '5 seconds');
INSERT INTO public.rides (customer_id, status, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000705', 'completed', now() - interval '5 days'),
  ('a0000000-0000-4000-8000-000000000709', 'completed', now() - interval '40 days'),
  ('a0000000-0000-4000-8000-000000000710', 'completed', now() - interval '40 days'),
  ('a0000000-0000-4000-8000-000000000712', 'completed', now() - interval '40 days'),
  ('a0000000-0000-4000-8000-000000000713', 'disputed',  now() - interval '40 days');

-- The campaigns for the new segments are inserted by each test, inside its own transaction: before
-- 00707 the CHECK refuses them, which is part of the RED.
RESET ROLE;
