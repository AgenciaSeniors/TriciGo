#!/usr/bin/env bash
# Rehearsal of migration 00849 (TG-447): a delivered shipment is charged to its reserve, once.
#   supabase/tests/00849/run.sh none                                               -> must FAIL (exit 1)
#   supabase/tests/00849/run.sh supabase/migrations/00849_business_delivery_charge.sql -> must PASS: migration
#     twice + tests, a CRLF copy, races with real sessions, and broken copies the tests catch.
# Needs PostGIS. ../00845/lib.sh says how to connect.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
[ "$MIG" = none ] || MIG="$(cd "$(dirname "$MIG")" && pwd)/$(basename "$MIG")"
cd "$DIR" || exit 2  # the scaffold reads other migrations from here
. "$DIR/../00845/lib.sh"
[ "$MIG" = none ] && red
green
crlf
. "$DIR/races.sh"
broken "the limit of the reserve"            "C3" 's/v_capture := LEAST\(v_ride.final_fare_cup, v_hold.amount_cup\);/v_capture := v_ride.final_fare_cup;/'
broken "what goes back"                      "C2" 's/^  IF v_rest > 0 THEN/  IF false THEN/'
broken "the order of the dollars that go back" "C6" 's/GREATEST\(v_hold.unbacked_cup - v_capture, 0\)/LEAST(v_hold.unbacked_cup, v_rest)/'
broken "what is missing"                     "S6" 's/^  ELSIF v_ride.final_fare_cup > v_capture THEN/  ELSIF false THEN/'
broken "the month of the business"           "S5" 's/^  INSERT INTO public.corporate_rides .*$/  WITH x AS (SELECT 1) SELECT 1 INTO v_rest WHERE false; INSERT INTO public.rpc_attempt_log (target_id, caller_uid, rpc_name, outcome)/; s/^  VALUES \(v_hold.corporate_account_id, p_ride_id, v_ride.customer_id, v_capture\);/  VALUES (p_ride_id, NULL, '"'x', 'x'"');/'
broken "the rescue of the delivery"          "F1" 's/^    EXCEPTION WHEN OTHERS THEN$/    EXCEPTION WHEN division_by_zero THEN/'
broken "the failure of the job"              "F6" 's/IF v_settled = 0 AND v_errors <> .*THEN/IF false THEN/'
broken "the disputes in the job"             "F5" "s/ OR \(r.status = 'disputed' AND r.completed_at IS NOT NULL\)\)/)/"
broken "the REVOKE on what is missing"       "has SELECT on business_extras" 's/^REVOKE ALL ON public.business_extras.*$//'
broken "the REVOKE on the charge"            "can call _business_settle" 's/^REVOKE ALL ON FUNCTION public._business_settle.*$//'
unknown "public.handle_corporate_ride_completion()" corporate_ride_payment another_key
unknown "public.apply_cargo_completion_bonus()" 0.05 0.06
unknown "public.prepare_account_deletion(uuid)" "2 hours" "3 hours"
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
