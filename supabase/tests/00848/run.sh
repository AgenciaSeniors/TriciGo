#!/usr/bin/env bash
# Rehearsal of migration 00848 (TG-445): an employee books a shipment of a pilot business.
#   supabase/tests/00848/run.sh none                                               -> must FAIL (exit 1)
#   supabase/tests/00848/run.sh supabase/migrations/00848_book_business_delivery.sql -> must PASS: migration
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
broken "the comparison of a repeated request"   "R7" 's/IF v_booked.request_hash <> v_hash THEN/IF false THEN/'
broken "the permission"                         "patched body of business_quote_check" 's/AND e.is_active AND e.can_book\) THEN/AND e.is_active) THEN/'
broken "the owner of the quote"                 "W2" 's/ AND q.requested_by = v_uid FOR UPDATE;/ FOR UPDATE;/'
broken "the end of the price"                   "W9" 's/ELSIF v_quote.expires_at <= clock_timestamp\(\)  --.*$/ELSIF false/'
broken "the minimum that moved"                 "W10b" 's/ AND c.min_fare_cup > v_quote.fare_cup\) THEN/ AND false) THEN/'
broken "the point of the place"                 "W11" 's/ELSIF abs\(v_place.lat - .*$/ELSIF false THEN/'
broken "the commission that completion reads"   "B4" 's/corporate_commission_rate = c_commission, //'
broken "the reserve"                            "B5" 's/PERFORM public._business_hold_open\(v_ride, v_quote.fare_cup\);/NULL;/'
broken "the reserves in the month's budget"     "M6" "s/AND h.status = 'active'\) THEN/AND false) THEN/"
broken "the fixed price"                        "F1" 's/^  IF public._business_ride\(OLD.id\) THEN/  IF false THEN/'
broken "the refusal of stops"                   "F3" 's/^  IF public._business_ride\(NEW.ride_id\) THEN/  IF false THEN/'
broken "the look at the discount"               "F7" 's/ OR v_discount <> 0 THEN/ THEN/'
broken "the end of the setting"                 "B11" "s/^  PERFORM set_config\('app.business_booking', '', true\);.*$//"
broken "the driver who left"                    "D2 quote 8" "s/^      AND dp.last_heartbeat_at > now\(\) - interval '30 days'$//"
broken "the world of the test accounts"         "D2 quote 8" 's/^      AND u.is_test = COALESCE.*$//'
broken "the one vehicle that takes all of it"   "D2 quote 1" 's/^      AND \(p_length_cm IS NULL OR v.max_cargo_length_cm >= p_length_cm\)$//'
broken "the REVOKE on the booking"              "only a signed-in person" 's/^REVOKE ALL ON FUNCTION public.book_business_delivery.*$//'
unknown "public.tg_rides_validate_corporate()" corporate_pilot_only corporate_only_pilot
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
