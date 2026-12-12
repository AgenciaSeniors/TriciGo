SET ROLE postgres;

INSERT INTO users VALUES
  ('10000000-0000-0000-0000-000000000001', '+12025550101'),
  ('10000000-0000-0000-0000-000000000002', '+12025550102'),
  ('10000000-0000-0000-0000-000000000003', '+12025550103');
INSERT INTO driver_profiles VALUES
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002');

-- Legacy payloads keep working and occupy the standard slot with the feature off.
INSERT INTO rides (id, customer_id) VALUES
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF NOT (SELECT requester_rides_along FROM rides WHERE id = '30000000-0000-0000-0000-000000000001') THEN
    RAISE EXCEPTION 'Legacy ride lost its standard slot';
  END IF;
  BEGIN
    INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone)
    VALUES ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
      false, 'Mara Perez', '5551-2345');
    RAISE EXCEPTION 'The feature was enabled on migration';
  EXCEPTION WHEN feature_not_supported THEN NULL;
  END;
END $$;

UPDATE platform_config SET value = 'true' WHERE key = 'guest_rides_enabled';
DO $$ BEGIN
  BEGIN
    INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone)
    VALUES (gen_random_uuid(), '10000000-0000-0000-0000-000000000001', false, 'Mara Perez', '5551-2345');
    RAISE ASSERT_FAILURE USING MESSAGE = 'A runtime flag bypassed the deployment gate';
  EXCEPTION WHEN feature_not_supported THEN NULL;
  END;
END $$;
-- Simulate the future ACL rollout in this disposable database only.
ALTER TABLE rides DROP CONSTRAINT rides_guest_booking_rollout;
INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone)
VALUES ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
  false, '  Mara   Perez ', '5551-2345');

DO $$ BEGIN
  IF (SELECT (passenger_name, passenger_phone) IS DISTINCT FROM ('Mara Perez'::text, '+5355512345'::text)
      FROM rides WHERE id = '30000000-0000-0000-0000-000000000002') THEN
    RAISE EXCEPTION 'Guest contact was not normalized';
  END IF;
  FOR guest IN 0..1 LOOP
    BEGIN
      INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone)
      VALUES (gen_random_uuid(), '10000000-0000-0000-0000-000000000001', guest = 0,
        CASE WHEN guest = 1 THEN 'Test Passenger' END, CASE WHEN guest = 1 THEN '5551-1234' END);
      RAISE ASSERT_FAILURE USING MESSAGE = 'The same slot was booked twice';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      IF SQLERRM <> 'customer_has_active_ride' THEN RAISE; END IF;
    END;
  END LOOP;
  FOR invalid IN 0..7 LOOP
    BEGIN
      INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone,
          ride_mode, shared_ride, scheduled_at, payment_method)
      VALUES (gen_random_uuid(), '10000000-0000-0000-0000-000000000003', invalid = 0,
          CASE invalid WHEN 1 THEN E'Mara\tPerez' WHEN 2 THEN ' ' ELSE 'Mara Perez' END,
          CASE invalid WHEN 3 THEN '+55511234' WHEN 4 THEN '+5375512345' ELSE '+12025550121' END,
          CASE invalid WHEN 5 THEN 'cargo' ELSE 'passenger' END, invalid = 6,
          CASE WHEN invalid = 7 THEN now() + interval '1 day' END, 'cash');
      RAISE ASSERT_FAILURE USING MESSAGE = format('Invalid guest payload accepted (%s)', invalid);
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  BEGIN
    UPDATE rides SET passenger_phone = '+12025550121' WHERE id = '30000000-0000-0000-0000-000000000002';
    RAISE ASSERT_FAILURE USING MESSAGE = 'Trusted write changed the booking contact';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM audit_log WHERE new_values ?| ARRAY['passenger_name', 'passenger_phone']
                                          OR old_values ?| ARRAY['passenger_name', 'passenger_phone']) THEN
    RAISE EXCEPTION 'Guest contact in ride audit';
  END IF;
END $$;

UPDATE rides SET status = 'accepted', driver_id = '20000000-0000-0000-0000-000000000001'
WHERE id = '30000000-0000-0000-0000-000000000002';
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);
DO $$ BEGIN
  IF (SELECT rider_phone FROM get_ride_contact_info('30000000-0000-0000-0000-000000000002'))
     IS DISTINCT FROM '+5355512345' THEN
    RAISE EXCEPTION 'Assigned driver did not get the guest phone';
  END IF;
  IF (SELECT (passenger_display_name, requester_phone) FROM
        get_ride_guest_details('30000000-0000-0000-0000-000000000002'))
      IS DISTINCT FROM ('Mara P.'::text, '+12025550101'::text) THEN
    RAISE EXCEPTION 'Assigned driver did not get the formatted name and fallback phone';
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000003', false);
DO $$ BEGIN
  BEGIN
    PERFORM * FROM get_ride_contact_info('30000000-0000-0000-0000-000000000002');
    RAISE ASSERT_FAILURE USING MESSAGE = 'Unassigned driver can call the contact RPC';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'not_authorized_for_ride' THEN RAISE; END IF;
  END;
END $$;
RESET ROLE;

SET ROLE postgres;
UPDATE rides SET status = 'completed', created_at = now() - interval '731 days'
WHERE id = '30000000-0000-0000-0000-000000000002';
RESET ROLE;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', false);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM get_ride_contact_info('30000000-0000-0000-0000-000000000002')
             WHERE rider_phone IS NOT NULL OR driver_phone IS NOT NULL)
     OR EXISTS (SELECT 1 FROM get_ride_guest_details('30000000-0000-0000-0000-000000000002')) THEN
    RAISE EXCEPTION 'Former trip contact leaked after completion';
  END IF;
END $$;
RESET ROLE;
SET ROLE postgres;
DO $$ BEGIN
  PERFORM anonymize_old_rides();
  IF EXISTS (SELECT 1 FROM rides WHERE id = '30000000-0000-0000-0000-000000000002'
    AND (requester_rides_along OR passenger_name IS NOT NULL OR passenger_phone IS NOT NULL)) THEN
    RAISE EXCEPTION 'Retention did not scrub the guest contact and preserve the slot';
  END IF;
END $$;

-- A pending standard ride may coexist with both slots. The batch keeps going
-- after the collision, and the guest slot alone does not prevent activation.
INSERT INTO rides (id, customer_id, scheduled_at) VALUES
  ('30000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', now() + interval '5 minutes'),
  ('30000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000003', now() + interval '5 minutes');
INSERT INTO rides (id, customer_id, requester_rides_along, passenger_name, passenger_phone)
VALUES ('30000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000003',
  false, 'Guest Two', '+12025550125');
DO $$ DECLARE v_activated integer; BEGIN
  -- Separate statement: an EXISTS in the same expression would read the
  -- snapshot taken before activate_scheduled_rides() wrote dispatch_calls.
  v_activated := activate_scheduled_rides();
  IF v_activated <> 1
     OR EXISTS (SELECT 1 FROM dispatch_calls WHERE id = '30000000-0000-0000-0000-000000000003')
     OR NOT EXISTS (SELECT 1 FROM dispatch_calls WHERE id = '30000000-0000-0000-0000-000000000004') THEN
    RAISE EXCEPTION 'Scheduled activation did not respect the standard slot';
  END IF;
END $$;
RESET ROLE;
