#!/usr/bin/env bash
# Rehearsal of migration 00845 (TG-445): the account of a pilot business and the credit by staff.
#   supabase/tests/00845/run.sh none                                                          -> must FAIL (exit 1)
#   supabase/tests/00845/run.sh supabase/migrations/00845_business_account_and_staff_credit.sql -> must PASS:
#     migration twice + tests, a CRLF copy, races with real sessions, and broken copies the tests catch.
# No PostGIS needed. lib.sh says how to connect.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
. "$DIR/lib.sh"
[ "$MIG" = none ] && red
green

# Races, with sessions of their own on the migrated database. EVA is the platform admin.
A=aaaaaaaa-0000-4000-8000-00000000000a
as_eva() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -c "SELECT set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000005',false)" "$@" 2>&1; }
credit="SELECT (public.admin_credit_business('$A', 1000, 'Transfer 9001', 'Recibo 1'))->>'repeated'"
as_eva -c "BEGIN" -c "$credit" -c "SELECT pg_sleep(0.6)" -c "COMMIT" >/dev/null & sleep 0.2
second=$(as_eva -c "$credit" | tail -1); wait
got="$second $(db -c "SELECT count(*) || '/' || sum(amount) FROM public.ledger_entries")"
[ "$got" = "true 1/1000" ] && echo "PASS two people credit the same payment at once: one credit" || { echo "FAIL the same payment twice at once: $got"; bad=1; }
as_eva -c "BEGIN" -c "SELECT public.admin_credit_business('$A', 500, 'Transfer 9002', 'Recibo 2')" -c "SELECT pg_sleep(0.6)" -c "COMMIT" >/dev/null & sleep 0.2
got=$(as_eva -c "SELECT public.admin_set_business_pilot('$A', false, 'Sale del piloto')" | grep -m1 ERROR); wait
grep -q "tiene saldo" <<< "$got" && echo "PASS the business leaves while a credit arrives: refused" || { echo "FAIL leaving during a credit: $got"; bad=1; }

crlf
broken "the check of who credits"          "C04" 's/^  IF v_uid IS NULL OR NOT public.is_admin\(\) THEN/  IF v_uid IS NULL THEN/'
broken "the check of one's own business"   "C14" 's/AND ce.user_id = v_uid AND ce.is_active/AND false/'
broken "the fresh rate"                    "C20" 's/public.get_fresh_exchange_rate\(\)/public.get_current_exchange_rate()/'
broken "the cleaning of the reference"     "C17" "s/^  v_key       text := .*$/  v_key       text := COALESCE(p_payment_reference, '');/"
broken "the amount in the repeated credit" "C18" 's/ OR v_credit.amount_cup IS DISTINCT FROM p_amount_cup//'
broken "the dollars behind the credit"     "C02" "s/'anchor_usd_cents_delta', p_amount_cup/'anchor_usd_cents_delta', 0 * p_amount_cup/"
broken "the floor at zero"                 "a constraint of the business account is missing" 's/CHECK \(corporate_account_id IS NULL OR balance >= 0\)/CHECK (true) NOT VALID/'
broken "the access to the statement"       "B7"  's/ OR NOT \(public.is_admin\(\) OR public.is_corp_admin\(p_account_id\)\)//'
broken "the card guard"                    "D1"  's/^  IF NEW.corporate_account_id IS NOT NULL AND/  IF false AND/'
broken "the REVOKE on the credits"         "has SELECT on business_credits" 's/^REVOKE ALL ON public.business_credits.*$//'
unknown "public.get_corporate_balance(uuid)" not_corporate_admin not_company_admin
unknown "public.prepare_account_deletion(uuid)" deletion_debt deletion_owes
unknown "public.admin_set_business_pilot(uuid,boolean,text)" self_action own_action
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
