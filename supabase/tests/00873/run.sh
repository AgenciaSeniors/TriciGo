#!/usr/bin/env bash
# Rehearsal of migration 00873 (TG-447): a parcel of a business that was picked up and not delivered.
#   supabase/tests/00873/run.sh none                                                   -> must FAIL (exit 1)
#   supabase/tests/00873/run.sh supabase/migrations/00873_business_undelivered_parcel.sql -> must PASS: migration
#     twice + tests, over the cancel_ride 00868 leaves, a CRLF copy, races with real sessions, and broken copies the tests catch.
# Needs PostGIS. ../00845/lib.sh says how to connect.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
[ "$MIG" = none ] || MIG="$(cd "$(dirname "$MIG")" && pwd)/$(basename "$MIG")"
cd "$DIR" || exit 2  # the scaffold reads other migrations from here
. "$DIR/../00845/lib.sh"
[ "$MIG" = none ] && red
green
fresh; db -f "$DIR/after-00868.sql" >/dev/null || { echo "could not leave the body of 00868" >&2; exit 2; }
for pass in 1 2; do apply "$MIG" || { echo "FAIL after 00868 (pass $pass)"; cat "$TMP/apply.err"; exit 1; }; done
check; report "after 00868: " && echo "PASS over the cancel_ride 00868 leaves, applied twice" || bad=1
crlf
. "$DIR/races.sh"
broken "the five minutes"                     "D6"  "s/v_parcel.at_door_at > now\(\) - interval '5 minutes'/false/"
broken "the two calls"                        "D7"  "s/v_parcel.failed_contacts < 2 THEN/v_parcel.failed_contacts < 1 THEN/"
broken "whose trail it is"                    "D5"  's/ AND le.driver_id = p_ride.driver_id$//'
broken "the trigger that stops a cancellation" "B3" "s/^  IF public._business_ride\(OLD.id\) THEN/  IF false THEN/"
broken "the half hour of the shop"            "R23" "s/^                  WHEN v_parcel.reported_at <= now\(\) - interval '30 minutes' THEN 'no_answer' END;/                  WHEN v_parcel.state <> 'waiting' OR v_parcel.reported_at <= now() - interval '30 minutes' THEN 'no_answer' END;/"
broken "the price on the screen"              "R17" 's/^  IF v_terms.fare_cup IS DISTINCT FROM p_expected_fare_cup THEN/  IF false THEN/'
broken "the limit of a return"                "L2"  's/^  ELSIF v_terms.missing_cup > 0 THEN/  ELSIF false THEN/'
broken "what other returns will owe"          "L19" "s/^       \+ \(SELECT COALESCE\(sum\(t.fare_cup - t.covered_cup\), 0\)/       + (SELECT COALESCE(sum(0), 0)/"
broken "what was reached and is not paid"     "L21" 's/^    OR EXISTS \(SELECT 1 FROM public.business_extras x JOIN public.business_order_blocks k .*$/    ;/'
broken "what a charge reached"                "L30" 's/^  PERFORM public._business_block\(NEW.corporate_account_id\);.*$//'
broken "what a return reached"                "L31" 's/^  PERFORM public._business_block\(v_account\);$//'
broken "what a wait reached, before a payment" "L28" 's/^    PERFORM public._business_block\(p_account_id\);  -- what it reached, before.*$//'
broken "what a wait reached, before a new limit" "L29" 's/^    PERFORM public._business_block\(p_account_id\);  -- what it reached with.*$//'
broken "the whole debt opens it"              "L23" 's/^(    OR EXISTS \(SELECT 1 FROM public.business_extras x JOIN .*) AND x.paid_cup < x.amount_cup\);$/\1);/'
broken "what a wait reached, before a return is not made" "L36" 's/^  PERFORM public._business_block\(v_return.corporate_account_id\);  -- what it reached.*$//'
broken "the debts that came after the first one" "L37" 's/WHERE \(d.blocked OR d.owed_cup/WHERE (d.owed_cup/'
broken "a charge that counts once"            "L32" 's/^             AND NOT EXISTS \(SELECT 1 FROM public.business_extras x WHERE x.ride_id = h.ride_id\)\)$/             )/'
broken "the year of the trail"                "K2"  "s/now\(\) - interval '365 days'/now() - interval '1 day'/"
broken "a parcel that has not ended"          "K16" "s/^      WHERE p.state IN \('delivered', 'returned', 'in_custody'\) AND /      WHERE /"
broken "a dispute on the way back"            "K5"  "s/^           WHERE EXISTS \(SELECT 1 FROM public.ride_disputes .*$/           WHERE false/"
broken "a dispute that is not new"            "K11" "s/d.status NOT IN \('resolved_rider', 'resolved_driver', 'closed'\)/d.status = 'open'/"
broken "a charge that was not made"           "K14" "s/^              OR EXISTS \(SELECT 1 FROM public.business_holds h WHERE h.ride_id = leg.id AND h.status = 'active'\)\)$/              )/"
broken "a return that is not paid"            "K6"  "s/^              OR EXISTS \(SELECT 1 FROM public.business_extras x WHERE x.ride_id = leg.id .*$//"
broken "a wait that runs"                     "W3"  "s/CASE WHEN r.status = 'arrived_at_pickup' THEN COALESCE\(r.pickup_at, now\(\)\) ELSE r.pickup_at END/r.pickup_at/"
broken "the hour the wait starts"             "W22" 's/public._ride_wait_starts_at\(r\)/r.driver_arrived_at/'
broken "a wait that ends with nothing to charge" "W17" 's/d.committed_cup \+ p_gone >= d.limit_cup/d.committed_cup >= d.limit_cup/'
broken "what a wait filled, at the pickup"    "W21" 's/^  IF public._business_ride\(NEW.id\) THEN$/  IF public._business_ride(NEW.id) AND NEW.status = '"'canceled'"' THEN/'
broken "the vehicle that has the parcel"      "R5"  's/^  UPDATE public.rides SET vehicle_id = v_ride.vehicle_id WHERE id = v_new.*$//'
broken "the commission of the pilot"          "R6"  's/commission_amount = round\(v_return.fare_cup \* c_commission\)::integer/commission_amount = commission_amount/'
broken "the link of the recipient"            "R12" 's/^  PERFORM public._business_link_revoke\(v_ride.id\);$//'
broken "the money of a return nobody made"    "R31" "s/^  IF v_return.covered_cup > 0 THEN/  IF false THEN/"
broken "the shipment of a return TriciGo took" "R42" "s/ AND p.state = 'return_authorized';$/ AND p.state = 'return_authorized' AND NOT EXISTS (SELECT 1 FROM public.business_parcels mine WHERE mine.ride_id = NEW.id AND mine.state = 'in_custody');/"
broken "who follows the shipment"             "R44" 's/v_access text := public._business_access\(p_ride_id\);/v_access text;/'
broken "who follows it on the way back"       "R45" "s/^ +\(SELECT h.followed_by FROM public.business_holds h WHERE h.ride_id = v_ride.id\)\);/          NULL);/"
broken "the point the price is for"           "R48" 's/ST_Y\(p_ride.dropoff_location::geometry\), ST_X\(p_ride.dropoff_location::geometry\)/ST_Y(p_ride.pickup_location::geometry), ST_X(p_ride.pickup_location::geometry)/'
broken "the REVOKE on the returns"            "00873: business_returns is open" 's/^REVOKE ALL ON public.business_returns .*$//'
broken "the REVOKE on the functions"          "wrong permissions" 's/^  FROM PUBLIC, anon, authenticated;$/  FROM anon;/'
unknown "public.cancel_ride(uuid,text)" ride_already_closed ride_closed
unknown "public._business_hold_open(uuid,integer)" fx_unavailable fx_missing
# before NUMBER FUNCTION -> without what that migration made, this one stops and leaves nothing.
before() { fresh
  db -c "DROP FUNCTION $2" >/dev/null || { echo "could not take $2 away" >&2; exit 2; }
  if apply "$MIG"; then echo "FAIL it runs before $1"; bad=1
  elif ! grep -q "00873: apply $1 first" "$TMP/apply.err"; then echo "FAIL before $1: $(grep -m1 ERROR "$TMP/apply.err")"; bad=1
  elif [ "$(db -c "SELECT to_regclass('public.business_parcels') IS NULL" | tr -d '\r')" != t ]; then echo "FAIL before $1 it leaves something"; bad=1
  else echo "PASS before $1 it does not run, and changes nothing"; fi; }
before 00870 "public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)"
before 00872 "public._business_access(uuid)"
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
