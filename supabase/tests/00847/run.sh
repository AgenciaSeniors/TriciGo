#!/usr/bin/env bash
# Rehearsal of migration 00847 (TG-445): the fare of a pilot shipment is reserved in fixed CUP.
#   supabase/tests/00847/run.sh none                                    -> must FAIL (exit 1)
#   supabase/tests/00847/run.sh supabase/migrations/00847_business_holds.sql -> must PASS: migration twice
#     + tests, a CRLF copy, races with real sessions, and broken copies the tests catch.
# No PostGIS needed. ../00845/lib.sh says how to connect.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
. "$DIR/../00845/lib.sh"
[ "$MIG" = none ] && red
green
crlf
. "$DIR/races.sh"
broken "the right type in the ledger"        "N2" "s/'transfer_out', 'business_hold'/'ride_hold', 'business_hold'/"
broken "the dollars the reserve took"        "N5" 's/v_hold.anchor_usd_cents, v_hold.unbacked_cup\);/v_hold.amount_cup \/ public.get_current_exchange_rate() * 100, 0);/'
broken "the check of the balance"            "H3" 's/IF v_wallet.balance < p_amount_cup THEN/IF false THEN/'
broken "the check of the pickup"             "R4" 's/ELSIF public._business_ride_picked_up\(v_ride\) THEN/ELSIF false THEN/'
broken "the transitions in that check"       "R4" 's/ OR EXISTS \($/ OR false AND EXISTS (/'
broken "the check of the pilot"              "H7" 's/^  IF NOT FOUND THEN/  IF false THEN/'
broken "the rescue of the cancellation"      "F1" 's/^    EXCEPTION WHEN OTHERS THEN$/    EXCEPTION WHEN division_by_zero THEN/'
broken "the failure of the job"              "F5" 's/IF v_failed > 0 AND v_released = 0 THEN/IF false THEN/'
broken "the exception of the other companies" "expected" 's/AND NOT EXISTS \(SELECT 1 FROM public.business_holds h WHERE h.ride_id = r.id\)/AND true/'
broken "the REVOKE on the reserves"          "has SELECT on business_holds" 's/^REVOKE ALL ON public.business_holds.*$//'
broken "the REVOKE on the opening"           "can call _business_hold_open" 's/^REVOKE ALL ON FUNCTION public._business_hold_open.*$//'
unknown "public.tg_rides_validate_corporate()" corporate_pilot_only corporate_only_pilot
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
