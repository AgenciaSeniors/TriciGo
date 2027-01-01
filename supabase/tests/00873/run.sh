#!/usr/bin/env bash
# Rehearsal of migration 00873 (TG-447): a parcel of a business that was picked up and not delivered.
#   supabase/tests/00873/run.sh none                                                   -> must FAIL (exit 1)
#   supabase/tests/00873/run.sh supabase/migrations/00873_business_undelivered_parcel.sql -> must PASS: migration
#     twice + tests, over the bodies 00868 and 00872 leave, a CRLF copy, races with real sessions, and broken copies the tests catch.
# Needs PostGIS. ../00845/lib.sh says how to connect.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
[ "$MIG" = none ] || MIG="$(cd "$(dirname "$MIG")" && pwd)/$(basename "$MIG")"
cd "$DIR" || exit 2  # the scaffold reads other migrations from here
. "$DIR/../00845/lib.sh"
[ "$MIG" = none ] && red
green
fresh; db -f "$DIR/after-00868-00872.sql" >/dev/null || { echo "could not leave the bodies of 00868 and 00872" >&2; exit 2; }
for pass in 1 2; do apply "$MIG" || { echo "FAIL after 00868 and 00872 (pass $pass)"; cat "$TMP/apply.err"; exit 1; }; done
check; report "after 00868 and 00872: " && echo "PASS over the bodies 00868 and 00872 leave, applied twice" || bad=1
crlf
. "$DIR/races.sh"
broken "the five minutes"                     "D6"  "s/v_parcel.at_door_at > now\(\) - interval '5 minutes'/false/"
broken "the two calls"                        "D7"  "s/e.event = 'failed_contact'\) < 2 THEN/e.event = 'failed_contact') < 1 THEN/"
broken "whose trail it is"                    "D5"  's/ AND le.driver_id = p_ride.driver_id$//'
broken "the trigger that stops a cancellation" "B3" "s/^  IF public._business_ride\(OLD.id\) THEN/  IF false THEN/"
broken "the half hour of the shop"            "R23" "s/^                  WHEN v_parcel.reported_at <= now\(\) - interval '30 minutes' THEN 'no_answer' END;/                  WHEN v_parcel.state <> 'waiting' OR v_parcel.reported_at <= now() - interval '30 minutes' THEN 'no_answer' END;/"
broken "the price on the screen"              "R17" 's/^  IF v_terms.fare_cup IS DISTINCT FROM p_expected_fare_cup THEN/  IF false THEN/'
broken "the limit of a return"                "L2"  's/^  ELSIF v_terms.missing_cup > 0 THEN/  ELSIF false THEN/'
broken "what other returns will owe"          "L19" "s/^     \+ \(SELECT COALESCE\(sum\(t.fare_cup - t.covered_cup\), 0\)/     + (SELECT COALESCE(sum(0), 0)/"
broken "the mark of the limit"                "L14" 's/^  NEW.blocks_orders := .*$/  NEW.blocks_orders := false;/'
broken "the order of a payment"               "L16" 's/^                   ORDER BY x.blocks_orders, x.created_at, x.ride_id FOR UPDATE LOOP/                   ORDER BY x.created_at, x.ride_id FOR UPDATE LOOP/'
broken "the vehicle that has the parcel"      "R5"  's/^  UPDATE public.rides SET vehicle_id = v_ride.vehicle_id WHERE id = v_new.*$//'
broken "the commission of the pilot"          "R6"  's/commission_amount = round\(v_return.fare_cup \* c_commission\)::integer/commission_amount = commission_amount/'
broken "the link of the recipient"            "R12" 's/^  PERFORM public._business_link_revoke\(v_ride.id\);$//'
broken "the money of a return nobody made"    "R31" "s/^  IF v_return.covered_cup > 0 THEN/  IF false THEN/"
broken "the REVOKE on the returns"            "00873: business_returns is open" 's/^REVOKE ALL ON public.business_returns .*$//'
broken "the REVOKE on the functions"          "wrong permissions" 's/^  FROM PUBLIC, anon, authenticated;$/  FROM anon;/'
unknown "public.cancel_ride(uuid,text)" ride_already_closed ride_closed
unknown "public._business_hold_open(uuid,integer)" fx_unavailable fx_missing
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
