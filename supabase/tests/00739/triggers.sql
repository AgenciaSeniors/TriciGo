-- The triggers that reach dispatch_ride and the rider's status push (pg_get_triggerdef, 00630 and
-- 00702), and the people of the cases.
SET ROLE postgres;
CREATE TRIGGER trg_on_ride_insert_dispatch AFTER INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.on_ride_insert_dispatch();
CREATE TRIGGER trg_redispatch_searching_on_ride_freed AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (old.status IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')
                     AND new.status IN ('completed', 'canceled') AND new.driver_id IS NOT NULL)
  EXECUTE FUNCTION public.tg_redispatch_searching_on_ride_freed();
CREATE TRIGGER trg_dispatch_on_delivery_details AFTER INSERT ON public.delivery_details
  FOR EACH ROW EXECUTE FUNCTION public.tg_dispatch_on_delivery_details();
CREATE TRIGGER trg_dispatch_on_driver_online AFTER UPDATE OF is_online ON public.driver_profiles
  FOR EACH ROW WHEN (new.is_online = true AND old.is_online IS DISTINCT FROM new.is_online)
  EXECUTE FUNCTION public.dispatch_searching_rides_near_driver();
CREATE TRIGGER trg_push_ride_status AFTER UPDATE OF status ON public.rides
  FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status)
  EXECUTE FUNCTION public.notify_ride_status_change();
RESET ROLE;

INSERT INTO public.users (id, role, full_name, phone) VALUES
  ('a7390000-0000-4000-8000-000000000001', 'customer', 'Ana', '+5355550001'),
  ('a7390000-0000-4000-8000-000000000002', 'customer', 'Beto', '+5355550002'),
  ('a7390000-0000-4000-8000-000000000003', 'admin', 'Admin', NULL),
  ('a7390000-0000-4000-8000-0000000000d1', 'driver', 'Chofer', NULL);
INSERT INTO public.driver_profiles (id, user_id, status, is_online, current_location)
VALUES ('d7390000-0000-4000-8000-000000000001', 'a7390000-0000-4000-8000-0000000000d1', 'approved', false, 'POINT(-82.36 23.13)');
INSERT INTO public.vehicles (driver_id, type, make, model, color, plate_number)
VALUES ('d7390000-0000-4000-8000-000000000001', 'triciclo', 'x', 'x', 'x', 'x');
INSERT INTO public.service_type_configs (slug, name_es, name_en) VALUES ('triciclo_basico', 'Triciclo', 'Tricycle');
