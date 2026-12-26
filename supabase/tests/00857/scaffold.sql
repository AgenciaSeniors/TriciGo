-- Scaffold of the rehearsal of 00857. run.sh loads first the scaffold and the migration of 00792. Here,
-- what a client goes through on ride_disputes: the JWT, the role checks, the policies and grants of
-- production on 2026-12-25, and the guard as it is live (md5 20b090fe5136655fc54707335566d88a).
SET client_min_messages = warning;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO postgres, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
SET ROLE postgres;
ALTER TABLE public.users ADD COLUMN role text NOT NULL DEFAULT 'customer';
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin')); END $$;
CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin', 'operator')); END $$;
CREATE FUNCTION public.is_operator() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role = 'operator'); END $$;
CREATE TABLE public.admin_actions (id bigint GENERATED ALWAYS AS IDENTITY, admin_id uuid, action text, target_type text, target_id text,
  reason text, old_values jsonb, new_values jsonb, created_at timestamptz DEFAULT now());
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $$ SELECT 'svc-key' $$;
CREATE FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) RETURNS void LANGUAGE sql AS $$ $$;
CREATE FUNCTION public.cron_http_post(text, url text, headers jsonb, body jsonb) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
DROP FUNCTION public._ops_acting_on(uuid) CASCADE;
ALTER FUNCTION public.tg_ride_disputes_close_escalations() SECURITY DEFINER;  -- as in production (00673)

CREATE OR REPLACE FUNCTION public.tg_ride_disputes_protect_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  -- 00673: ops staff inside an ops function acting on this dispute.
  IF is_admin() OR public._ops_acting_on(NEW.id) THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN NEW;  -- service-role / SECDEF (e.g. process_dispute_refund)
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'under_review' THEN
    NEW.status := OLD.status;
  END IF;
  NEW.id                      := OLD.id;
  NEW.ride_id                 := OLD.ride_id;
  NEW.opened_by               := OLD.opened_by;
  NEW.reason                  := OLD.reason;
  NEW.description             := OLD.description;
  NEW.evidence_urls           := OLD.evidence_urls;
  NEW.priority                := OLD.priority;
  NEW.respondent_id           := OLD.respondent_id;
  NEW.resolution              := OLD.resolution;
  NEW.resolution_notes        := OLD.resolution_notes;
  NEW.refund_amount_trc       := OLD.refund_amount_trc;
  NEW.refund_transaction_id   := OLD.refund_transaction_id;
  NEW.assigned_to             := OLD.assigned_to;
  NEW.admin_notes             := OLD.admin_notes;
  NEW.sla_first_response_at   := OLD.sla_first_response_at;
  NEW.sla_resolution_deadline := OLD.sla_resolution_deadline;
  NEW.support_ticket_id       := OLD.support_ticket_id;
  NEW.incident_report_id      := OLD.incident_report_id;
  NEW.created_at              := OLD.created_at;
  NEW.resolved_at             := OLD.resolved_at;
  NEW.ride_estimated_fare_trc := OLD.ride_estimated_fare_trc;
  NEW.ride_final_fare_trc     := OLD.ride_final_fare_trc;
  RETURN NEW;
END;
$function$;

ALTER TABLE public.ride_disputes ENABLE ROW LEVEL SECURITY;
CREATE POLICY dispute_select ON public.ride_disputes FOR SELECT USING (opened_by = auth.uid() OR respondent_id = auth.uid() OR is_admin());
CREATE POLICY dispute_update ON public.ride_disputes FOR UPDATE USING (respondent_id = auth.uid() OR is_admin());
CREATE POLICY rd_admin_select ON public.ride_disputes FOR SELECT TO authenticated USING (is_admin());
CREATE POLICY rd_admin_update ON public.ride_disputes FOR UPDATE TO authenticated USING (is_admin());
CREATE POLICY ride_disputes_select_operator ON public.ride_disputes FOR SELECT TO authenticated USING ((SELECT is_operator()));
GRANT ALL ON public.ride_disputes TO anon, authenticated, service_role;
GRANT ALL ON public.admin_actions TO service_role;
-- As production until the change of 2026-10-30: a new table is open to the three API roles.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;

INSERT INTO public.users (id, full_name, role) VALUES
  ('a8570000-0000-4000-8000-000000000001', 'María Pérez', 'customer'), ('a8570000-0000-4000-8000-000000000003', 'Carlos Hernández', 'driver'),
  ('a8570000-0000-4000-8000-000000000007', 'Ana Operadora', 'operator'), ('a8570000-0000-4000-8000-000000000008', 'Admin Uno', 'admin'),
  ('a8570000-0000-4000-8000-00000000000a', 'Mar Keting', 'marketing');
INSERT INTO public.driver_profiles (id, user_id) VALUES ('d8570000-0000-4000-8000-000000000003', 'a8570000-0000-4000-8000-000000000003');
-- 1 open, 2 under review, 3 escalated, 4 resolved, 5 closed; 6 old and closed, 0 old and resolved, 7 old and open, 8 answered, 9 for the race.
INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_address, dropoff_address, created_at)
SELECT ('b8570000-0000-4000-8000-00000000000' || n)::uuid, 'a8570000-0000-4000-8000-000000000001', 'd8570000-0000-4000-8000-000000000003', 'disputed', 'A', 'B',
       now() - CASE WHEN n IN (6, 7, 0) THEN interval '800 days' ELSE interval '1 day' END FROM generate_series(0, 9) n;
INSERT INTO public.ride_disputes (id, ride_id, opened_by, respondent_id, reason, description, status, admin_notes)
SELECT ('c8570000-0000-4000-8000-00000000000' || n)::uuid, ('b8570000-0000-4000-8000-00000000000' || n)::uuid, 'a8570000-0000-4000-8000-000000000001',
       'a8570000-0000-4000-8000-000000000003', 'wrong_fare', 'Me cobró de más',
       (ARRAY['resolved_driver', 'open', 'under_review', 'escalated', 'resolved_rider', 'closed', 'closed', 'open', 'open', 'open'])[n + 1], CASE WHEN n IN (0, 4, 6, 7) THEN 'Nota vieja ' || n END
FROM generate_series(0, 9) n;
RESET ROLE;
