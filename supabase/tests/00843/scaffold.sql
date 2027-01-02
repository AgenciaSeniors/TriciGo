-- Added to the scaffold of 00842 (lib.sh loads that one first, with 00840 and 00842 applied and company
-- A in the pilot): Gil works in A, and Cora works in B as well.
SET SESSION AUTHORIZATION tricigo_owner;
INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES
  ('aaaaaaaa-0000-4000-8000-00000000000a', '10000000-0000-4000-8000-000000000007', 'employee', 'a0000000-0000-4000-8000-000000000001');

INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by) VALUES
  ('bbbbbbbb-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-000000000003', 'employee', 'd0000000-0000-4000-8000-000000000004');
UPDATE public.corporate_accounts SET monthly_budget_trc = 1500, current_month_spent = 300;
RESET SESSION AUTHORIZATION;
