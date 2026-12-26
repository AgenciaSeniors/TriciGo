-- Scaffold of the rehearsal of migration 00863 (TG-499).
-- Built on the one of 00814 (rides and ride_waypoints with their policies, the stops' guard and the
-- recalc that production ran before 00795), plus 00814, 00834 and 00852 themselves.
-- Real, from their own migrations: the guards of 00653 on the five tables, register_corporate_account
-- (00601), and the functions of live-bodies.sql. ride_disputes is the table of the rehearsal of 00607.
-- Stand-ins, kept minimal and labelled: what a push, an SMS or a staff alert would have sent is a row
-- of public.outbox, and the tables have only the columns that are used here.
\ir ../00814/scaffold.sql

SET client_min_messages = warning;
CREATE EXTENSION IF NOT EXISTS postgis;
SET ROLE postgres;
\ir ../../migrations/00814_client_ride_date_and_stop_limit.sql
-- The type the location has in production, which 00852 reads.
ALTER TABLE public.ride_waypoints ALTER COLUMN location TYPE geography(Point, 4326) USING location::geography;
-- 00341, as production has it (00834 checks its md5; 00814's scaffold has it without its comments).
CREATE OR REPLACE FUNCTION public.tg_recalc_fare_on_waypoint_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_ride_id uuid;
BEGIN
  v_ride_id := COALESCE(NEW.ride_id, OLD.ride_id);
  PERFORM public.recalc_ride_estimate_with_waypoints(v_ride_id);
  RETURN COALESCE(NEW, OLD);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'tg_recalc_fare_on_waypoint_change failed for ride %: % %',
    v_ride_id, SQLSTATE, SQLERRM;
  RETURN COALESCE(NEW, OLD);
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_recalc_fare_on_waypoint_change() FROM PUBLIC, anon, authenticated;
\ir ../../migrations/00834_company_refuses_unpaid_stop.sql
\ir ../../migrations/00852_client_stop_order_and_place.sql

ALTER TABLE public.users ADD COLUMN full_name text;
ALTER TABLE public.rides
  ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true,
  ADD COLUMN passenger_name text, ADD COLUMN passenger_phone text,
  ADD COLUMN payment_method text NOT NULL DEFAULT 'cash',
  ADD COLUMN final_fare_trc integer, ADD COLUMN share_token text;

-- 00299: a ride is born with the contract of its price. Only what the recalc of the stops reads.
CREATE FUNCTION public.tg_rides_create_estimate_snapshot() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  INSERT INTO ride_pricing_snapshots (ride_id, snapshot_type, subtotal, total) VALUES (NEW.id, 'estimate', NEW.estimated_fare_cup, NEW.estimated_fare_cup);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_rides_create_estimate_snapshot AFTER INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_create_estimate_snapshot();

CREATE TABLE public.outbox (id bigserial PRIMARY KEY, kind text NOT NULL, target uuid, detail text);

-- 00123, as production has it.
CREATE TABLE public.rpc_attempt_log (
  id bigserial PRIMARY KEY, rpc_name text NOT NULL, caller_uid uuid, target_id uuid, outcome text NOT NULL,
  metadata jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION public.log_rpc_attempt(p_rpc_name text, p_caller_uid uuid, p_target_id uuid, p_outcome text, p_metadata jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $function$
BEGIN
  INSERT INTO rpc_attempt_log (rpc_name, caller_uid, target_id, outcome, metadata)
  VALUES (p_rpc_name, p_caller_uid, p_target_id, p_outcome, p_metadata);
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.log_rpc_attempt(text, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- ── The five tables of 00653, with their policies ──
CREATE TYPE public.incident_type AS ENUM ('sos', 'harassment', 'accident', 'dangerous_driving', 'other', 'review_abuse');
CREATE TYPE public.incident_severity AS ENUM ('low', 'medium', 'high', 'critical');
CREATE TYPE public.incident_status AS ENUM ('open', 'investigating', 'resolved', 'dismissed');

CREATE TABLE public.ride_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid REFERENCES public.rides(id),
  sender_id uuid REFERENCES public.users(id), body text, created_at timestamptz DEFAULT now(), read_at timestamptz);
CREATE TABLE public.lost_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid REFERENCES public.rides(id),
  reporter_id uuid REFERENCES public.users(id),
  driver_id uuid REFERENCES public.users(id),
  description text, category text DEFAULT 'other', photo_urls text[] DEFAULT '{}', status text DEFAULT 'reported',
  driver_response text, driver_found boolean, return_fee_cup integer, return_location text, return_notes text,
  admin_notes text, resolved_by uuid,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), resolved_at timestamptz);
CREATE TABLE public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id), ride_id uuid REFERENCES public.rides(id),
  category text, subject text, description text, status text DEFAULT 'open', priority text DEFAULT 'normal',
  assigned_to uuid, created_at timestamptz DEFAULT now(), updated_at timestamptz, resolved_at timestamptz);
CREATE TABLE public.ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_id uuid REFERENCES public.users(id), message text, is_admin boolean DEFAULT false,
  created_at timestamptz DEFAULT now());
CREATE TABLE public.incident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid REFERENCES public.rides(id), reported_by uuid REFERENCES public.users(id),
  against_user_id uuid REFERENCES public.users(id), type public.incident_type,
  severity public.incident_severity DEFAULT 'medium', description text, evidence_urls text[] DEFAULT '{}',
  status public.incident_status DEFAULT 'open', resolved_by uuid, resolved_at timestamptz, resolution_notes text,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), review_id uuid);
ALTER TABLE public.ride_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lost_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY lost_items_insert ON public.lost_items FOR INSERT WITH CHECK (reporter_id = auth.uid());
CREATE POLICY lost_items_select ON public.lost_items FOR SELECT USING (reporter_id = auth.uid() OR driver_id = auth.uid() OR is_admin());
CREATE POLICY lost_items_update ON public.lost_items FOR UPDATE USING (reporter_id = auth.uid() OR driver_id = auth.uid() OR is_admin());
CREATE POLICY "Users create own tickets" ON public.support_tickets FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users read own tickets" ON public.support_tickets FOR SELECT USING (user_id = auth.uid() OR is_admin());
CREATE POLICY "Ticket participants insert messages" ON public.ticket_messages FOR INSERT WITH CHECK (
  sender_id = auth.uid() AND EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = ticket_id AND (t.user_id = auth.uid() OR is_admin())));
CREATE POLICY "Ticket participants read messages" ON public.ticket_messages FOR SELECT USING (
  EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = ticket_id AND (t.user_id = auth.uid() OR is_admin())));
CREATE POLICY ir_admin ON public.incident_reports USING (is_admin());
CREATE POLICY ir_insert ON public.incident_reports FOR INSERT WITH CHECK (reported_by = (SELECT auth.uid()));
CREATE POLICY ir_select ON public.incident_reports FOR SELECT USING (reported_by = (SELECT auth.uid()) OR against_user_id = (SELECT auth.uid()) OR is_admin());

-- 00165 and 00668: the SMS and the staff push of an SOS.
CREATE FUNCTION public.notify_trusted_contacts_on_sos()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
BEGIN
  IF NEW.type = 'sos' THEN INSERT INTO outbox (kind, target, detail) VALUES ('sos', NEW.reported_by, NEW.id::text); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER incident_reports_notify_sos AFTER INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.notify_trusted_contacts_on_sos();

\ir ../../migrations/00653_chat_support_lost_items_guards.sql

-- ── ride_disputes: the table of 00607's rehearsal, after 00607 ──
CREATE TABLE public.ride_disputes (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  ride_id uuid NOT NULL REFERENCES public.rides(id),
  opened_by uuid NOT NULL REFERENCES public.users(id),
  reason text NOT NULL, description text NOT NULL, evidence_urls text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open', priority text NOT NULL DEFAULT 'normal',
  respondent_id uuid, respondent_message text, respondent_evidence_urls text[] NOT NULL DEFAULT '{}', respondent_replied_at timestamptz,
  resolution text, resolution_notes text, refund_amount_trc integer, refund_transaction_id uuid, assigned_to uuid, admin_notes text,
  sla_first_response_at timestamptz, sla_resolution_deadline timestamptz,
  support_ticket_id uuid REFERENCES public.support_tickets(id), incident_report_id uuid REFERENCES public.incident_reports(id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, resolved_at timestamptz,
  ride_estimated_fare_trc integer, ride_final_fare_trc integer,
  CONSTRAINT one_dispute_per_ride UNIQUE (ride_id));
ALTER TABLE public.ride_disputes ENABLE ROW LEVEL SECURITY;
CREATE POLICY dispute_insert ON public.ride_disputes FOR INSERT WITH CHECK (opened_by = auth.uid() AND EXISTS (
  SELECT 1 FROM rides WHERE rides.id = ride_disputes.ride_id AND rides.status IN ('completed', 'disputed')
    AND (rides.customer_id = auth.uid() OR rides.driver_id IN (SELECT dp.id FROM driver_profiles dp WHERE dp.user_id = auth.uid()))));
CREATE POLICY dispute_select ON public.ride_disputes FOR SELECT USING (opened_by = auth.uid() OR respondent_id = auth.uid() OR is_admin());

-- ── Companies (00601) ──
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'tricicoin', 'corporate_cash');
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users(id),
  account_type public.wallet_account_type NOT NULL, balance integer NOT NULL DEFAULT 0, held_balance integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'TRC', anchor_usd_cents numeric,
  CONSTRAINT wallet_accounts_user_id_account_type_key UNIQUE (user_id, account_type));
ALTER TABLE public.corporate_accounts
  ALTER COLUMN id SET DEFAULT gen_random_uuid(),
  ADD COLUMN name text, ADD COLUMN contact_phone text, ADD COLUMN contact_email text, ADD COLUMN tax_id text,
  ADD COLUMN status text NOT NULL DEFAULT 'pending', ADD COLUMN created_by uuid REFERENCES public.users(id),
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE public.corporate_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id), role text NOT NULL DEFAULT 'employee',
  is_active boolean NOT NULL DEFAULT true, added_by uuid NOT NULL REFERENCES public.users(id),
  CONSTRAINT corporate_employees_corporate_account_id_user_id_key UNIQUE (corporate_account_id, user_id));

\ir live-bodies.sql
CREATE TRIGGER trg_ride_disputes_protect_insert BEFORE INSERT ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_disputes_protect_insert();

\ir ../../migrations/00601_register_corporate_account.sql
-- 00793: its table, and a stand-in of submit_corporate_client_request_keyed, which calls the one above.
CREATE TABLE public.corporate_request_receipts (
  owner_id uuid NOT NULL, request_id uuid NOT NULL, payload_digest text NOT NULL, account_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), CONSTRAINT corporate_request_receipts_pkey PRIMARY KEY (owner_id, request_id));
ALTER TABLE public.corporate_request_receipts ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.company_request(p_name text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS $$
DECLARE v jsonb := register_corporate_account(auth.uid(), p_name, '+5355550001', NULL, NULL);
BEGIN
  INSERT INTO corporate_request_receipts VALUES (auth.uid(), gen_random_uuid(), '-', (v ->> 'id')::uuid);
  RETURN v;
END $$;

-- Tables that lost a column long ago, as some of production's: the row that is given back has to fit them.
ALTER TABLE public.support_tickets ADD COLUMN gone text;
ALTER TABLE public.support_tickets DROP COLUMN gone, ADD COLUMN after_gone text;
ALTER TABLE public.ride_waypoints ADD COLUMN gone text;
ALTER TABLE public.ride_waypoints DROP COLUMN gone, ADD COLUMN after_gone text;

GRANT ALL ON public.ride_messages, public.lost_items, public.support_tickets, public.ticket_messages,
  public.incident_reports, public.ride_disputes TO anon, authenticated, service_role;

-- What the checks start from: two riders, a driver, finished rides of Ana with that driver, and one of Beto.
UPDATE public.users SET full_name = 'Ana' WHERE id = 'a0000000-0000-4000-8000-0000000000a1';
INSERT INTO public.rides (id, customer_id, driver_id, service_type, status, pickup_location, pickup_address, dropoff_location, dropoff_address, estimated_fare_cup, estimated_fare_trc, final_fare_trc, created_at)
SELECT ('e0000000-0000-4000-8000-00000000000' || n)::uuid,
       CASE WHEN n = 9 THEN 'b0000000-0000-4000-8000-0000000000b2' ELSE 'a0000000-0000-4000-8000-0000000000a1' END::uuid,
       'd1000000-0000-4000-8000-0000000000d4', 'moto_standard', 'completed',
       'POINT(-82.36 23.13)', 'Capitolio', 'POINT(-82.39 23.14)', 'Hotel Nacional', 2000, 2000, 2000, now() - interval '2 hours'
  FROM generate_series(1, 9) n;
RESET ROLE;

DO $md5$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('tg_ride_disputes_protect_insert',      '23426e0f3faecbaaf506068b4b0a4938'),
      ('ensure_wallet_account',                '6f01c44a2ecd5afe0b625347b43c203f'),
      ('register_corporate_account',           'dac5cd9b7280d8940a1df670c2949460')) v(fn, md5)
  LOOP
    IF (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.fn) IS DISTINCT FROM r.md5 THEN
      RAISE EXCEPTION 'scaffold: % is not the body of its migration', r.fn;
    END IF;
  END LOOP;
END
$md5$;
