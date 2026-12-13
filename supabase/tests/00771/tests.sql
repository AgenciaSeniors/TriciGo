SET ROLE postgres;
INSERT INTO public.users (id, phone, full_name, role, sms_notifications_enabled) VALUES
  ('10000000-0000-0000-0000-000000000001', '+12025550101', 'Test Requester', 'customer', false),
  ('00000000-0000-0000-0000-0000000000a1', '+12025550102', 'Test Driver', 'driver', false);
INSERT INTO public.trusted_contacts (user_id, name, phone, email) VALUES
  ('10000000-0000-0000-0000-000000000001', 'SMS Contact', '+12025550103', NULL),
  ('10000000-0000-0000-0000-000000000001', 'Email Contact', '+12025550104', 'contact@example.invalid'),
  ('00000000-0000-0000-0000-0000000000a1', 'Driver Contact', '+12025550105', NULL);
INSERT INTO public.rides (id, customer_id, requester_rides_along) VALUES
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', false),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', true);

UPDATE public.rides SET status = 'accepted' WHERE id = '30000000-0000-0000-0000-000000000001';
UPDATE public.rides SET status = 'completed' WHERE id = '30000000-0000-0000-0000-000000000001';
INSERT INTO public.incident_reports (type, reported_by, ride_id)
VALUES ('sos', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM net._calls) OR EXISTS (SELECT 1 FROM public.rate_limits) THEN
    RAISE EXCEPTION 'Guest requester notification sent or consumed contact quota';
  END IF;
END $$;

UPDATE public.rides SET status = 'accepted' WHERE id = '30000000-0000-0000-0000-000000000002';
UPDATE public.rides SET status = 'completed' WHERE id = '30000000-0000-0000-0000-000000000002';
INSERT INTO public.incident_reports (type, reported_by, ride_id) VALUES
  ('sos', '10000000-0000-0000-0000-000000000001', NULL),
  ('sos', '00000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF (SELECT count(*) FROM net._calls WHERE url LIKE '%/send-email') <> 2
     OR (SELECT count(*) FROM net._calls WHERE body->>'event_type' = 'trusted_contact_share') <> 1
     OR (SELECT count(*) FROM net._calls WHERE body->>'event_type' = 'trip_completed_safe') <> 1
     OR (SELECT count(*) FROM net._calls WHERE body->>'event_type' = 'sos_alert') <> 3 THEN
    RAISE EXCEPTION 'Self ride, driver SOS, or standalone SOS notifications regressed';
  END IF;
END $$;
RESET ROLE;
