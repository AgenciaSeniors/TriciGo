#!/usr/bin/env bash
# Rehearsal of migration 00875 (TG-447): correcting what a business was charged, its disputes and its claims.
#   supabase/tests/00875/run.sh none                                                               -> must FAIL (exit 1)
#   supabase/tests/00875/run.sh supabase/migrations/00875_business_corrections_and_claims.sql -> must PASS: migration
#     twice + tests, a CRLF copy, races with real sessions, broken copies the tests catch, and live bodies nobody knows.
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
broken "the corrections that were made"        "C8"  's/^          - COALESCE\(\(SELECT sum\(c.amount_cup\).*$/          - 0)::integer/'
broken "the price on the screen"               "C7"  's/^  IF p_expected_cost_cup IS NOT NULL AND .*$/  IF false THEN/'
broken "forgiving first"                       "C9"  's/^  v_forgiven := LEAST.*$/  v_forgiven := 0;/'
broken "the same call again"                   "C3"  's/^  IF v_done.request_key IS NOT NULL THEN$/  IF false THEN/'
broken "whose business it is"                  "C18" 's/^  ELSIF public._business_own_ride\(v_ride\) THEN$/  ELSIF false THEN/'
broken "the rate of today"                     "C19" 's/^    IF COALESCE\(public.get_fresh_exchange_rate\(\), 0\) <= 0 THEN$/    IF false THEN/'
broken "the business that left"                "C21" 's/ AND b.enrolled FOR SHARE;$/ FOR SHARE;/'
broken "what it reached, before a part is forgiven" "L5" 's/^    PERFORM public._business_block\(v_hold.corporate_account_id\);.*$//'
broken "forgiven is as paid"                   "L6"  's/SET paid_cup = paid_cup \+ v_forgiven, forgiven_cup/SET forgiven_cup/; s/CHECK \(forgiven_cup BETWEEN 0 AND paid_cup\)/CHECK (forgiven_cup >= 0)/'
broken "who answers for the shipment, first"   "H1"  's/(p_ride.id, p_ride.customer_id\)\)) DESC, e.user_id LIMIT 20 LOOP/\1 ASC, e.user_id LIMIT 20 LOOP/; s/82b557728d553285b2b39abed1438ca5/507eb8ac94cd49356c0978ff838d21cc/'
broken "who wrote the claim, first"            "H2"  's/ORDER BY \(e.user_id = p_also\) DESC, /ORDER BY /'
broken "the trail of an open claim"            "T1"  "s/c.ride_id = leg.id AND c.status IN \('open'/c.ride_id = leg.id AND c.status IN ('none'/; s/81b5d2937ed90748d5687d32609e760d/b871e00dae5304f2f88889ba283ac10d/"
broken "the claims only of its shipments"      "K28" 's/^       AND public._business_access\(c.ride_id\) IS NOT NULL$//'
broken "the claims about money"                "K26" "s/^       AND \(c.kind <> 'charge' OR .*$//"
broken "the pickup"                            "K9"  's/^  ELSIF v_ride.pickup_at IS NULL THEN$/  ELSIF false THEN/'
broken "the state the panel showed"            "K20" 's/^  ELSIF v_claim.status IS DISTINCT FROM p_expected_status OR /  ELSIF /'
broken "who works there and answers"           "K23" 's/^  IF public._business_own_ride\(v_ride\) THEN$/  IF false THEN/'
broken "the reason only for the team"          "G1"  "s/'reason', CASE WHEN v_team THEN c.reason END/'reason', c.reason/"
broken "the REVOKE on the corrections"         "00875: business_corrections is open" 's/^REVOKE ALL ON public.business_corrections .*$//'
broken "the REVOKE on the functions"           "wrong permissions" 's/^  FROM PUBLIC, anon, authenticated, service_role;$/  FROM anon;/'
unknown "public.process_dispute_refund(uuid,uuid,integer,text,text)" "Dispute not found" "No dispute"
unknown "public.get_platform_earnings()" "admin role required" "admins only"
unknown "public.prune_business_parcel_events(integer)" in_custody in_hand
unknown "public._team_digest_totals(date)" team_digest_bad_day bad_day
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
