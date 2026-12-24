-- Scaffold of the rehearsal of 00818 (one tip per ride).
-- add_tip is the one git installs: 00386 and the wallet lock of 00421, run as they are. Its body in
-- production was not read for this rehearsal: the migration stops if it is any other.
-- is_admin is a stand-in for the one of 00592 (the same answers, without current_user_role).
-- Ana (a…) rides, Luis (d…) drives, Eva (e…) is another rider, Cora (c…) an admin.
SET client_min_messages = warning;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['postgres', 'anon', 'authenticated', 'service_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I', r); END IF;
  END LOOP;
END $$;
GRANT anon, authenticated, service_role TO postgres;
RESET client_min_messages;
ALTER SCHEMA public OWNER TO postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
SET ROLE postgres;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'driver_cash', 'tricicoin', 'platform_revenue');
CREATE TYPE public.ledger_entry_type AS ENUM ('adjustment');
CREATE TYPE public.ledger_transaction_status AS ENUM ('pending', 'posted');

CREATE TABLE public.users (id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'customer');
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin'));
END $$;
CREATE TABLE public.driver_profiles (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users(id));
CREATE TABLE public.rides (
  id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES public.users(id),
  driver_id uuid REFERENCES public.driver_profiles(id), status text NOT NULL, tip_amount integer
);
CREATE TABLE public.wallet_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id),
  account_type public.wallet_account_type NOT NULL, balance integer NOT NULL DEFAULT 0, held_balance integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'TRC', is_active boolean NOT NULL DEFAULT true, UNIQUE (user_id, account_type),
  CONSTRAINT wallet_accounts_customer_balance_non_negative CHECK (account_type <> 'customer_cash' OR balance >= 0)
);
CREATE TABLE public.ledger_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key text NOT NULL UNIQUE,
  type public.ledger_entry_type NOT NULL, status public.ledger_transaction_status NOT NULL DEFAULT 'pending',
  reference_type text, reference_id uuid, description text NOT NULL DEFAULT '', metadata jsonb,
  created_by uuid REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id uuid NOT NULL REFERENCES public.ledger_transactions(id),
  account_id uuid NOT NULL REFERENCES public.wallet_accounts(id), amount integer NOT NULL, balance_after integer NOT NULL
);
-- 00011, with the INSERT policy of 00295.
CREATE TABLE public.tips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.rides(id),
  from_user_id uuid NOT NULL REFERENCES public.users(id), to_driver_id uuid NOT NULL REFERENCES public.users(id),
  amount integer NOT NULL CHECK (amount > 0), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tips ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can read own tips" ON public.tips FOR SELECT USING (from_user_id = auth.uid() OR to_driver_id = auth.uid());
CREATE POLICY "Users can create tips on own rides" ON public.tips
  FOR INSERT
  WITH CHECK (
    from_user_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.rides r
      WHERE r.id = tips.ride_id
        AND r.customer_id = auth.uid()
        AND r.status IN ('in_progress', 'arrived_at_destination', 'completed', 'disputed')
        AND (
          -- The driver of this ride must match the tipped driver
          tips.to_driver_id IN (
            SELECT dp.user_id FROM public.driver_profiles dp
            WHERE dp.id = r.driver_id
          )
        )
    )
  );
-- As production gives them today, so only the RLS and the functions stand between a client and a row.
GRANT ALL ON public.tips TO anon, authenticated, service_role;
GRANT SELECT ON public.rides, public.driver_profiles TO authenticated;
-- 00218: a new function is not for everybody by default.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

SET client_min_messages = warning;
\ir ../../migrations/00386_add_tip_tricicoin_and_reconcile.sql
\ir ../../migrations/00421_driver_wallet_stale_and_tip_race.sql
RESET client_min_messages;
-- 00348 took anon off add_tip.
REVOKE ALL ON FUNCTION public.add_tip(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_tip(uuid, uuid, integer) TO authenticated, service_role;

INSERT INTO public.users VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'customer'), ('dddddddd-0000-4000-8000-000000000001', 'driver'),
  ('eeeeeeee-0000-4000-8000-000000000001', 'customer'), ('cccccccc-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.driver_profiles VALUES
  ('dddddddd-0000-4000-8000-0000000000ff', 'dddddddd-0000-4000-8000-000000000001'),
  ('cccccccc-0000-4000-8000-0000000000ff', 'cccccccc-0000-4000-8000-000000000001');
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'customer_cash', 1000), ('eeeeeeee-0000-4000-8000-000000000001', 'customer_cash', 1000),
  ('dddddddd-0000-4000-8000-000000000001', 'tricicoin', 0);
-- All the rides are finished. Eva rode the 6 and Ana the others. Cora drove the 7, and has no wallet yet.
INSERT INTO public.rides (id, customer_id, driver_id, status)
SELECT ('00000000-0000-4000-8000-00000000000' || n)::uuid,
       CASE WHEN n = 6 THEN 'eeeeeeee-0000-4000-8000-000000000001'::uuid ELSE 'aaaaaaaa-0000-4000-8000-000000000001' END,
       CASE WHEN n = 7 THEN 'cccccccc-0000-4000-8000-0000000000ff'::uuid ELSE 'dddddddd-0000-4000-8000-0000000000ff' END, 'completed'
FROM generate_series(1, 8) n;
RESET ROLE;
