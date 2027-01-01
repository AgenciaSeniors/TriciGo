-- Scaffold of the 00875 rehearsal: the one of 00873 (company A with 100,000 CUP at 1,000 per dollar, a shipment from the booking
-- to the charge with the real functions) with that migration applied, the functions of 00872 that say who follows a shipment, the
-- disputes with the columns of production, and live-bodies.sql. run.sh stands in this folder, so awk finds the migrations.
-- Stand-ins: the tables that the three reports read and nothing here fills.
\ir ../00873/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
ALTER TABLE public.business_holds ADD COLUMN followed_by uuid REFERENCES public.users(id);
\set f `awk '/^CREATE OR REPLACE FUNCTION public.(_business_staff|_ride_contact|_business_access|_business_shipment_refused)\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { on = 0 }' ../../migrations/00872_*.sql`
:f
\ir ../../migrations/00873_business_undelivered_parcel.sql

DROP TABLE public.ride_disputes;
CREATE TABLE public.ride_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL UNIQUE REFERENCES public.rides(id), opened_by uuid NOT NULL, reason text NOT NULL,
  description text NOT NULL, status text NOT NULL DEFAULT 'open', respondent_id uuid, resolution text, resolution_notes text,
  refund_amount_trc integer CHECK (refund_amount_trc >= 0), refund_transaction_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, resolved_at timestamptz);
CREATE TABLE public.ride_dispute_escalations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), dispute_id uuid NOT NULL REFERENCES public.ride_disputes(id) ON DELETE CASCADE, resolution text NOT NULL,
  suggested_trc integer NOT NULL CHECK (suggested_trc > 0), reason text NOT NULL, status text NOT NULL DEFAULT 'pending', escalated_by uuid NOT NULL,
  escalated_at timestamptz NOT NULL DEFAULT now(), resolved_by uuid, resolved_at timestamptz, refund_transaction_id uuid);

ALTER TABLE public.rides ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS signup_code text;
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE public.payment_intents ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE public.promotion_uses ADD COLUMN IF NOT EXISTS created_at timestamptz;
CREATE TABLE public.driver_heartbeat_log (driver_profile_id uuid, beat_at timestamptz, is_online boolean);
CREATE TABLE public.referrals (referee_id uuid, referrer_id uuid, created_at timestamptz);
CREATE TABLE public.campaigns (status text, sent_at timestamptz);
CREATE TABLE public.support_tickets (status text);
CREATE TABLE public.cuba_pois_submissions (status text);
\ir live-bodies.sql
REVOKE ALL ON FUNCTION public._ops_notice_push(text, uuid, uuid[], text, text, jsonb), public._ops_is_ride_party(uuid) FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ride_disputes_close_escalations AFTER UPDATE OF status ON public.ride_disputes FOR EACH ROW EXECUTE FUNCTION public.tg_ride_disputes_close_escalations();
-- It exists in production since the first commission.
SELECT public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue');
RESET SESSION AUTHORIZATION;
DO $same$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(e.name || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES ('process_dispute_refund', 'b0663f88ef8b7867010e3ec1c6b796dd'),
    ('admin_refund_escalated_dispute', '8cc92ccd8cfca929768415f5c5f311b1'),
    ('get_platform_earnings', '115e9eba6603191db52ddbd56e0f7d88'),
    ('get_admin_dashboard_metrics', '0c7ede326a3e45b73903561a19c57ff3'),
    ('_team_digest_totals', 'cfc76615b07ff5415740ab3e123fef9f'),
    ('get_business_statement', 'cebfcf5da44b48f6095a436246503c98'),
    ('_panel_real_rides', '7695058ec3f702081a724222195eabe8'),
    ('_ops_notice_push', '84e3327e29155deeac108cc6fd54ac6b'),
    ('_ops_is_ride_party', '8511443b949ae86d4c97959ef8d14f63'),
    ('tg_ride_disputes_close_escalations', 'b88f991c172074e1f95ce9c4e9c0287a')) AS e(name, want)
  LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = 'public'::regnamespace
  WHERE md5(p.prosrc) IS DISTINCT FROM e.want;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'scaffold: not the production body: %', v_bad; END IF;
END
$same$;
