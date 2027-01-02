-- Scaffold of the rehearsal of 00888: 00887's, with 00887 applied, and what a notice needs: sms_log with the
-- columns that production has on 2027-01-02 (00032, and user_id without NOT NULL), and the state of a ride.
\ir ../00887/scaffold.sql
SET SESSION AUTHORIZATION postgres;
\ir ../../migrations/00887_rescue_undelivered_login_codes.sql
CREATE TYPE public.ride_status AS ENUM ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
  'in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed');
CREATE TABLE public.rides (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status public.ride_status NOT NULL DEFAULT 'searching');
CREATE TABLE public.sms_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  phone text NOT NULL,
  message_body text NOT NULL,
  ride_id uuid REFERENCES public.rides(id),
  event_type text NOT NULL,
  twilio_sid text,
  status text NOT NULL DEFAULT 'sent',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sms_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_log_admin_select ON public.sms_log FOR SELECT USING (public.is_admin());
GRANT ALL ON public.sms_log, public.rides TO service_role;
GRANT SELECT, UPDATE, DELETE ON public.sms_log, public.rides TO anon, authenticated;
RESET SESSION AUTHORIZATION;
