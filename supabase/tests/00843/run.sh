#!/usr/bin/env bash
# Rehearsal of migration 00843 (TG-444): the places of a pilot business, the permission to ask for
# shipments, and what an employee reads.
#   supabase/tests/00843/run.sh none                                                                 -> must FAIL (exit 1)
#   supabase/tests/00843/run.sh supabase/migrations/00843_business_places_and_booking_permission.sql -> must PASS:
#     migration twice + tests, a CRLF copy, and broken copies the tests must catch.
# The contract, the connection and the helpers are in ../00842/lib.sh. No PostGIS needed.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
. "$DIR/../00842/lib.sh"
[ "$MIG" = none ] && red
green
crlf

broken "the admin check when adding a place"   "P5"  's/^    WITH CHECK \(public.is_pilot_business\(corporate_account_id\) AND public.is_corp_admin\(corporate_account_id\)\);/    WITH CHECK (public.is_pilot_business(corporate_account_id));/'
broken "the admin check when changing one"     "P14" 's/^    USING \(public.is_pilot_business\(corporate_account_id\) AND public.is_corp_admin\(corporate_account_id\)\)/    USING (public.is_pilot_business(corporate_account_id))/; s/^    WITH CHECK \(public.is_pilot_business\(corporate_account_id\) AND public.is_corp_admin\(corporate_account_id\)\);/    WITH CHECK (true);/'
broken "the pilot check of the places"         "P11" 's/public.is_pilot_business\(corporate_account_id\) AND public.is_corp_admin/public.is_corp_admin/'
broken "who belongs, to read a place"          "R3"  's/^    USING \(public.is_pilot_business\(corporate_account_id\)$/    USING (true/'
broken "the places in use"                     "R1"  's/^           AND \(is_active OR /           AND (true OR /'
broken "the operator"                          "R7"  's/^    USING \(\(SELECT public.is_operator\(\)\)\);/    USING (false);/'
broken "the columns a client may write"        "has UPDATE on business_pickups" 's/^GRANT UPDATE \(name, .*$/GRANT UPDATE ON public.business_pickups TO authenticated;/'
broken "the REVOKE on the table"               "a client role has" 's/^REVOKE ALL ON public.business_pickups.*$//'
broken "the stop at 200"                       "P26" 's/>= 200 THEN/>= 20000 THEN/'
broken "the name of a place in use"            "P18" 's/^CREATE UNIQUE INDEX IF NOT EXISTS business_pickups_name_key/CREATE INDEX IF NOT EXISTS business_pickups_name_key/'
broken "the permission that goes with them"    "B11" 's/ OR NOT NEW.is_active OR NOT OLD.is_active$//'
broken "the permission of the row before"      "B13" 's/^     OR NEW.user_id <> OLD.user_id OR/     OR/'
broken "the permission nobody comes in with"   "B14" "s/^  IF TG_OP = 'INSERT' OR/  IF TG_OP = 'NONE' OR/"
broken "the closed company row"                "M1"  's/ AND NOT public.is_pilot_business\(corporate_account_id\)\);$/);/'
broken "the active membership in the reader"   "M9"  's/ AND e.is_active AND public._business_pilot_enrolled/ AND public._business_pilot_enrolled/'
broken "the name of one company only"           "P18a" 's/^  ON public.business_pickups \(corporate_account_id, lower\(name\)\)/  ON public.business_pickups (lower(name))/'
broken "the 200 of one company only"           "P27" 's/ WHERE p.corporate_account_id = NEW.corporate_account_id\) >= 200/) >= 200/'
broken "a column the page changes"             "P12" 's/^GRANT UPDATE \(name, address, lat, lng,/GRANT UPDATE (name, lat,/'
broken "the place that stays"                  "P30" 's/(created_by .*REFERENCES public.users\(id\))/\1 ON DELETE CASCADE/'
broken "the account that works"                "P28" 's/^    JOIN users u ON u.id = e.user_id AND u.is_active$//'
broken "who gives the permission"              "B7b" 's/^        AND NOT \(public.is_corp_admin\(NEW.corporate_account_id\) AND /        AND NOT (/'
broken "the pilot in the permission"           "B7c" 's/ AND public.is_pilot_business\(NEW.corporate_account_id\)\) THEN$/) THEN/'
broken "the company in the permission"         "B13a" 's/ OR NEW.corporate_account_id <> OLD.corporate_account_id THEN$/ THEN/'
broken "the visible name"                      "P21c" "s/ AND name !~ '\[\[:cntrl:\]\]'//"
broken "who made it out of sight"              "a client reads who made a place" 's/^GRANT SELECT \(id, corporate_account_id,/GRANT SELECT (id, created_by, corporate_account_id,/'
broken "the REVOKE on the reader"              "anon can call" 's/^REVOKE ALL ON FUNCTION public.get_my_businesses.*$//'

# A policy, a body or another way in that nobody knows stops the migration.
refuses() { # NAME SQL TEXT
  fresh; db -c "SET ROLE tricigo_owner; $2" || exit 2
  if apply "$MIG"; then echo "FAIL $1 does not stop the migration"; bad=1
  elif grep -q "$3" "$TMP/apply.err"; then echo "PASS $1 stops the migration"; else echo "FAIL $1: $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; fi
}
refuses "an unknown policy" "ALTER POLICY corporate_employees_self_read ON public.corporate_employees USING (user_id = auth.uid() AND is_active)" "not the policy this migration knows"
refuses "another way to read a company" "CREATE POLICY anyone ON public.corporate_accounts FOR SELECT TO authenticated USING (true)" "does not know reads a company: corporate_accounts.anyone"
refuses "another body of the admin check" "CREATE OR REPLACE FUNCTION public.is_corp_admin(p_account_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS 'SELECT true'" "not the function this migration knows"
refuses "a permission of another shape" "ALTER TABLE public.corporate_employees ADD COLUMN can_book boolean" "can_book does not start as no"

# Two admins at once with 199 places: one gets in.
A=aaaaaaaa-0000-4000-8000-00000000000a
one_more() { echo "$(person "$1") INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng) VALUES ('$A', '$2', 'Calle 8', 23.1, -82.3);"; }
limit_race() {
  db -c "INSERT INTO public.business_pickups (corporate_account_id, name, address, lat, lng, is_active, created_by)
         SELECT '$A', 'L' || n, 'Calle', 23.1, -82.3, false, 'a0000000-0000-4000-8000-000000000001' FROM generate_series(1, 199) n" || exit 2
  race "$(one_more a0000000-0000-4000-8000-000000000001 Uno)" "$(one_more b0000000-0000-4000-8000-000000000002 Dos)"
  LAST="$(db -c "SELECT count(*) FROM public.business_pickups")"; }
use "$MIG"; limit_race
says "two at once do not pass the 200" '[ "$LAST" = 200 ] && grep -q "demasiados locales" "$TMP/second.err"'
nolock "s/ WHERE ca.id = NEW.corporate_account_id FOR NO KEY UPDATE;/ WHERE ca.id = NEW.corporate_account_id;/"; limit_race
says "without the lock on the company the race passes them" '[ "$LAST" = 201 ]'
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
