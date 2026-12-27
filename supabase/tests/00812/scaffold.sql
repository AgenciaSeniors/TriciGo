-- Scaffold of the rehearsal of 00812: the 00796 scaffold and 00796 itself, as production has them,
-- plus what the panel needs to decide (the admin UPDATE policy of 00027, its log) and some requests
-- already decided. Alice aaaa and Bob bbbb are customers, Carol cccc an admin, Dave dddd a driver.
\ir ../00796/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00796_corporate_request_details.sql

CREATE POLICY corporate_accounts_admin_update ON public.corporate_accounts FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND role IN ('admin', 'super_admin')));
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  old_values jsonb, new_values jsonb, reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
UPDATE public.users SET full_name = 'Carol Admin' WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

-- Requests of before the migration. 01 approved, 02 rejected, 03 suspended after its approval,
-- 04 pending, 05 rejected fleet (driver_fleets), 06 approved fleet (flag), 07 rejected without a private row,
-- 08 approved, with the form that 00791 left in suspended_reason when the applicant was an admin.
INSERT INTO public.corporate_accounts (id, name, contact_phone, contact_email, tax_id, status, created_by, approved_at, suspended_reason, is_fleet_owner, updated_at)
SELECT ('00000000-0000-4000-8000-0000000000' || n)::uuid, 'Vieja ' || n, '+53511111' || n, 'vieja' || n || '@example.invalid', 'NIT' || n, st,
       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ap, rs, fl, '2026-12-10 12:00+00'
  FROM (VALUES
    ('01', 'approved',  '2026-12-02 12:00+00'::timestamptz, NULL,     false),
    ('02', 'rejected',  NULL,                               'Motivo', false),
    ('03', 'suspended', '2026-12-03 12:00+00',              'Pausa',  false),
    ('04', 'pending',   NULL,                               NULL,     false),
    ('05', 'rejected',  NULL,                               'Motivo', false),
    ('06', 'approved',  '2026-12-06 12:00+00',              NULL,     true),
    ('07', 'rejected',  NULL,                               'Motivo', false),
    ('08', 'approved',  '2026-12-08 12:00+00',              '{"request": {"comments": "Nota 08"}}', false)) v(n, st, ap, rs, fl);
INSERT INTO public.driver_fleets VALUES ('00000000-0000-4000-8000-000000000005');
INSERT INTO public.corporate_request_details (account_id, contact_name, sector, comments, requires_invoice)
SELECT ('00000000-0000-4000-8000-0000000000' || n)::uuid, 'Persona ' || n, 'tourism', 'Nota ' || n, true
  FROM unnest(ARRAY['01', '02', '03', '04']) n;
INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, created_at) VALUES
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'approve_corporate', 'corporate_account', '00000000-0000-4000-8000-000000000001', '2026-12-02 12:00:01+00');
RESET ROLE;
