-- Scaffold of the rehearsal of 00856. run.sh loads first the scaffold and the migration of 00732 (users,
-- rate limits, the log, the real _support_ticket_push, and the stand-in of cron_http_post that keeps
-- each call in rehearsal_http). Here, ride_disputes as in production on 2026-12-25: its columns, its
-- INSERT policy and the guard of 00607 (md5 23426e0f3faecbaaf506068b4b0a4938).
SET client_min_messages = warning;
SET ROLE postgres;
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid UNIQUE NOT NULL REFERENCES public.users(id));
ALTER TABLE public.rides ADD COLUMN driver_id uuid REFERENCES public.driver_profiles(id),
  ADD COLUMN status public.ride_status NOT NULL DEFAULT 'completed',
  ADD COLUMN estimated_fare_trc integer, ADD COLUMN final_fare_trc integer;
CREATE TABLE public.ride_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.rides(id) CONSTRAINT one_dispute_per_ride UNIQUE,
  opened_by uuid NOT NULL, reason text NOT NULL, description text NOT NULL,
  evidence_urls text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open' CONSTRAINT chk_dispute_status_valid CHECK (status = ANY (ARRAY['open', 'under_review', 'resolved_rider', 'resolved_driver', 'escalated', 'closed'])),
  priority text NOT NULL DEFAULT 'normal', respondent_id uuid, respondent_message text,
  respondent_evidence_urls text[] NOT NULL DEFAULT '{}', respondent_replied_at timestamptz,
  resolution text, resolution_notes text, refund_amount_trc integer, refund_transaction_id uuid, assigned_to uuid,
  admin_notes text, sla_first_response_at timestamptz, sla_resolution_deadline timestamptz,
  support_ticket_id uuid, incident_report_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz, resolved_at timestamptz, ride_estimated_fare_trc integer, ride_final_fare_trc integer
);
CREATE OR REPLACE FUNCTION public.tg_ride_disputes_protect_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_customer    uuid;
  v_driver_user uuid;
  v_has_driver  boolean;
  v_est_trc     integer;
  v_final_trc   integer;
BEGIN
  IF auth.uid() IS NULL OR is_admin() THEN
    RETURN NEW;
  END IF;

  SELECT r.customer_id, dp.user_id, r.driver_id IS NOT NULL, r.estimated_fare_trc, r.final_fare_trc
    INTO v_customer, v_driver_user, v_has_driver, v_est_trc, v_final_trc
  FROM rides r
  LEFT JOIN driver_profiles dp ON dp.id = r.driver_id
  WHERE r.id = NEW.ride_id;

  -- The respondent is the other party of the ride, computed the way
  -- disputeService.createDispute does; never an account the client names.
  IF v_customer = NEW.opened_by THEN
    NEW.respondent_id := v_driver_user;
  ELSIF v_has_driver THEN
    NEW.respondent_id := v_customer;
  ELSE
    NEW.respondent_id := NULL;
  END IF;

  -- The opener supplies ride_id, reason, description and evidence_urls.
  -- Everything else a dispute starts with belongs to the platform.
  NEW.status                   := 'open';
  NEW.priority                 := 'normal';
  NEW.respondent_message       := NULL;
  NEW.respondent_evidence_urls := '{}';
  NEW.respondent_replied_at    := NULL;
  NEW.resolution               := NULL;
  NEW.resolution_notes         := NULL;
  NEW.refund_amount_trc        := NULL;
  NEW.refund_transaction_id    := NULL;
  NEW.assigned_to              := NULL;
  NEW.admin_notes              := NULL;
  NEW.support_ticket_id        := NULL;
  NEW.incident_report_id       := NULL;
  NEW.resolved_at              := NULL;
  NEW.ride_estimated_fare_trc  := v_est_trc;
  NEW.ride_final_fare_trc      := v_final_trc;
  NEW.created_at               := now();
  NEW.updated_at               := NULL;
  NEW.sla_first_response_at    := now() + interval '24 hours';
  NEW.sla_resolution_deadline  := now() + interval '72 hours';
  RETURN NEW;
END;
$function$;
CREATE TRIGGER trg_ride_disputes_protect_insert BEFORE INSERT ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_disputes_protect_insert();
ALTER TABLE public.ride_disputes ENABLE ROW LEVEL SECURITY;
CREATE POLICY dispute_insert ON public.ride_disputes FOR INSERT WITH CHECK ((opened_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM rides
  WHERE ((rides.id = ride_disputes.ride_id) AND ((rides.customer_id = auth.uid()) OR (rides.driver_id IN ( SELECT dp.id
           FROM driver_profiles dp
          WHERE (dp.user_id = auth.uid())))) AND (rides.status = ANY (ARRAY['completed'::ride_status, 'disputed'::ride_status]))))));
CREATE POLICY dispute_select ON public.ride_disputes FOR SELECT USING (opened_by = auth.uid() OR respondent_id = auth.uid() OR is_admin());
GRANT SELECT, INSERT ON public.ride_disputes TO authenticated;
GRANT SELECT ON public.rides, public.driver_profiles TO authenticated;
GRANT ALL ON public.ride_disputes TO service_role;
RESET ROLE;
