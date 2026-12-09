-- Seed for the 00706 rehearsal. Loaded before the migration, as superuser, so the two
-- profiles that already share a carnet (X1, X2) exist the way the three pairs exist in prod.
--   D1 old approved driver: phone 5355550171 confirmed, e-mail ok@x.com confirmed, carnet 85010112345
--   N1 new empty account: phone 5355550134 confirmed, no driver profile data
--   G1 Google-only empty account: no phone, g1@gmail.com proven by a Google identity
--   P1 old approved driver whose e-mail was never confirmed: carnet 90020254321
--   X1, X2 an existing duplicate pair: carnet 77030311111
--   S1 account with the synthetic phone_…@tricigo.app address
--   V1 account whose e-mail is already confirmed
--   U1 account with an unconfirmed real e-mail
--   B1 blocked old driver with a confirmed e-mail: carnet 66040411111
--   Q1, Q2 two new accounts without a driver profile
--   D1 is online and has two push devices; N1 has one
INSERT INTO auth.users (id, phone, phone_confirmed_at, email) VALUES
  ('d1000000-0000-4000-8000-000000000001', '5355550171', now(), 'ok@x.com'),
  ('d1000000-0000-4000-8000-000000000002', '5355550134', now(), 'phone_5355550134@tricigo.app'),
  ('d1000000-0000-4000-8000-000000000003', NULL, NULL, 'g1@gmail.com'),
  ('d1000000-0000-4000-8000-000000000004', '5355550199', now(), 'phone_5355550199@tricigo.app'),
  ('d1000000-0000-4000-8000-000000000005', '5355550105', now(), 'phone_5355550105@tricigo.app'),
  ('d1000000-0000-4000-8000-000000000006', '5355550106', now(), 'phone_5355550106@tricigo.app'),
  ('d1000000-0000-4000-8000-000000000007', '5355550177', now(), 'phone_5355550177@tricigo.app'),
  ('d1000000-0000-4000-8000-000000000008', '5355550108', now(), 'v1@x.com'),
  ('d1000000-0000-4000-8000-000000000009', '5355550109', now(), 'phone_5355550109@tricigo.app'),
  ('d1000000-0000-4000-8000-00000000000b', '5355550111', now(), 'b1@x.com');
INSERT INTO auth.sessions (user_id) VALUES
  ('d1000000-0000-4000-8000-000000000001'), ('d1000000-0000-4000-8000-000000000001');
INSERT INTO auth.refresh_tokens (user_id) VALUES ('d1000000-0000-4000-8000-000000000001');

INSERT INTO auth.identities (user_id, provider, identity_data) VALUES
  ('d1000000-0000-4000-8000-000000000003', 'google', '{"email": "g1@gmail.com", "email_verified": true}');

INSERT INTO public.users (id, email, full_name, role, phone, email_verified_at) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'ok@x.com', 'Dora Uno', 'driver', '+5355550171', now()),
  ('d1000000-0000-4000-8000-000000000002', NULL, '', 'customer', '+5355550134', NULL),
  ('d1000000-0000-4000-8000-000000000003', 'g1@gmail.com', 'Gabo', 'customer', NULL, NULL),
  ('d1000000-0000-4000-8000-000000000004', 'p1@x.com', 'Pepe', 'driver', '+5355550199', NULL),
  ('d1000000-0000-4000-8000-000000000005', NULL, 'Xavi', 'driver', '+5355550105', NULL),
  ('d1000000-0000-4000-8000-000000000006', NULL, 'Xavi Dos', 'driver', '+5355550106', NULL),
  ('d1000000-0000-4000-8000-000000000007', 'phone_5355550177@tricigo.app', 'Sintético', 'customer', '+5355550177', NULL),
  ('d1000000-0000-4000-8000-000000000008', 'v1@x.com', 'Vera', 'customer', '+5355550108', now()),
  ('d1000000-0000-4000-8000-000000000009', 'me@x.com', 'Uma', 'customer', '+5355550109', NULL);
INSERT INTO public.users (id, email, full_name, role, phone, email_verified_at, is_active) VALUES
  ('d1000000-0000-4000-8000-00000000000b', 'b1@x.com', 'Bloqueado', 'driver', '+5355550111', now(), false);
-- Q1, Q2: two new accounts that register at the same moment (concurrency cases).
INSERT INTO public.users (id, full_name, role) VALUES
  ('d1000000-0000-4000-8000-00000000000c', 'Quique', 'customer'),
  ('d1000000-0000-4000-8000-00000000000d', 'Queta', 'customer');

INSERT INTO public.driver_profiles (id, user_id, status, identity_number, created_at) VALUES
  ('e1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'approved', '85010112345', now() - interval '90 days'),
  ('e1000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', 'pending_verification', NULL, now()),
  ('e1000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000004', 'approved', '90020254321', now() - interval '60 days'),
  ('e1000000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000005', 'approved', '77030311111', now() - interval '50 days'),
  ('e1000000-0000-4000-8000-000000000006', 'd1000000-0000-4000-8000-000000000006', 'approved', '77030311111', now() - interval '10 days'),
  ('e1000000-0000-4000-8000-00000000000b', 'd1000000-0000-4000-8000-00000000000b', 'approved', '66040411111', now() - interval '40 days');

GRANT SELECT, INSERT, UPDATE ON public.driver_profiles TO authenticated;

-- D1 is online with its app's push devices; N1 has a device too (untouched when D1 moves).
UPDATE public.driver_profiles SET is_online = true, auto_offline_at = now() + interval '1 hour'
WHERE user_id = 'd1000000-0000-4000-8000-000000000001';
INSERT INTO public.user_devices (user_id, push_token) VALUES
  ('d1000000-0000-4000-8000-000000000001', 'ExponentPushToken[d1-old-phone]'),
  ('d1000000-0000-4000-8000-000000000001', 'ExponentPushToken[d1-tablet]'),
  ('d1000000-0000-4000-8000-000000000002', 'ExponentPushToken[n1]');
