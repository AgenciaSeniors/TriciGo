-- Added on top of supabase/tests/00601/scaffold.sql plus migration 00601
-- (see scaffold.sql). What 00791 touches that the 00601 scaffold does not have:
-- the UPDATE side of corporate_accounts.
--
-- tg_corporate_accounts_protect_admin_fields is the 00625 body. Production
-- has the 00672 patch on top, which only adds an ops-staff branch
-- (_ops_acting_on) that never applies to a customer or a plain admin, so it is
-- left out here.
CREATE OR REPLACE FUNCTION public.tg_corporate_accounts_protect_admin_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF is_admin() THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF current_setting('app.trusted_corporate_update', true) = '1' THEN
    NEW.status              := OLD.status;
    NEW.commission_percent  := OLD.commission_percent;
    NEW.monthly_budget_trc  := OLD.monthly_budget_trc;
    NEW.per_ride_cap_trc    := OLD.per_ride_cap_trc;
    NEW.is_fleet_owner      := OLD.is_fleet_owner;
    NEW.approved_at         := OLD.approved_at;
    NEW.suspended_at        := OLD.suspended_at;
    NEW.suspended_reason    := OLD.suspended_reason;
    NEW.created_by          := OLD.created_by;
    NEW.id                  := OLD.id;
    NEW.created_at          := OLD.created_at;
    RETURN NEW;
  END IF;

  NEW.status              := OLD.status;
  NEW.commission_percent  := OLD.commission_percent;
  NEW.current_month_spent := OLD.current_month_spent;
  NEW.is_fleet_owner      := OLD.is_fleet_owner;
  NEW.approved_at         := OLD.approved_at;
  NEW.suspended_at        := OLD.suspended_at;
  NEW.suspended_reason    := OLD.suspended_reason;
  NEW.created_by          := OLD.created_by;
  NEW.id                  := OLD.id;
  NEW.created_at          := OLD.created_at;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_corporate_accounts_protect_admin_fields
  BEFORE UPDATE ON public.corporate_accounts
  FOR EACH ROW EXECUTE FUNCTION public.tg_corporate_accounts_protect_admin_fields();

-- 00027
CREATE POLICY corporate_accounts_corp_admin_update ON public.corporate_accounts
  FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.corporate_employees
                  WHERE corporate_account_id = corporate_accounts.id
                    AND user_id = auth.uid() AND role = 'admin' AND is_active = true));
