#!/usr/bin/env bash
# Rehearsal of migration 00872 (TG-446): what a shop reads of its shipments and does with them.
#   supabase/tests/00872/run.sh none                                                                 -> must FAIL (exit 1)
#   supabase/tests/00872/run.sh supabase/migrations/00872_business_shipments_reader_and_handoff.sql -> must PASS: migration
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
broken "who works there today"                 "G1"  's/AND e.user_id = p_user_id AND e.is_active$/AND e.user_id = p_user_id/'
broken "the blocked accounts"                  "G3"  's/u.id = e.user_id AND u.is_active$/u.id = e.user_id/'
broken "the deleted accounts"                  "G4"  "s/e.user_id <> '00000000-0000-0000-0000-000000000099'/e.user_id IS NOT NULL/"
broken "the filter of whose it is"             "R3"  "s/AND \(v_staff = 'admin' OR c.id = v_uid\)/AND true/"
broken "the money only for admins"             "R4"  "s/CASE WHEN v_staff = 'admin' THEN h.captured_cup END/h.captured_cup/"
broken "the day of Cuba"                       "R7"  's/\(h.opened_at AT TIME ZONE public.cuba_tz\(h.opened_at\)\)::date >= p_from/true/'
broken "the tie of the pages"                  "R10" 's/\(h.opened_at, h.ride_id\) < \(p_before, COALESCE\(p_before_ride, .*\)\)\)/h.opened_at < p_before)/'
broken "the policy for who left"               "still reads its rides" 's/AS RESTRICTIVE FOR SELECT/AS PERMISSIVE FOR SELECT/'
broken "the refusal of what who left writes"   "G7"  's/^  IF public._business_requester_left\(OLD.id\) THEN/  IF false THEN/'
broken "the rule of who may follow"            "H4"  "s/COALESCE\(public._business_staff\(v_account, p_user_id\), 'member'\) = 'member'/false/"
broken "the requester who is still there"      "H2"  's/ELSIF public._business_staff\(v_account, v_ride.customer_id\) IS NOT NULL THEN/ELSIF false THEN/'
broken "the picked up parcel"                  "C5"  's/ AND NOT public._business_ride_picked_up\(p_ride\);/;/'
broken "the state the screen showed"           "C4"  's/ELSIF v_ride.status::text IS DISTINCT FROM p_expected_status THEN/ELSIF false THEN/'
broken "the cancellation in the name of the business" "C2" "s/^    PERFORM set_config\('request.jwt.claim.sub', '', true\).*$//"
broken "the time of a search"                  "S2"  's/AND public._business_search_ends_at\(p_ride\) <= now\(\)$//'
broken "the help of support"                   "S4"  's/ra.help_requested_at > now\(\) - k.keep OR /false OR /'
broken "whose request it is"                   "Q7"  's/ AND q.requested_by = v_uid AND q.request_key = p_request_key;$/ AND q.request_key = p_request_key;/'
broken "who may close one"                     "Q8"  's/^  IF v_member THEN .*$/  IF true THEN/'
broken "the 30 days of a closed one"           "Q9"  "s/^      WHERE c.closed_at < now\(\) - interval '30 days' ORDER BY/      WHERE true ORDER BY/"
broken "the REVOKE on the closed requests"     "business_closed_requests is open" 's/^REVOKE ALL ON public.business_closed_requests .*$//'
broken "the REVOKE on who answers for a ride"  "wrong permissions" 's/^  public._business_staff\(uuid, uuid\), public._ride_contact\(uuid, uuid\), public._business_access/  public._business_staff(uuid, uuid), public._business_access/'
unknown "public.get_ride_contact_info(uuid)" ride_not_found ride_lost
unknown "public.notify_ride_status_change()" "Conductor asignado" "Hay conductor"
unknown "public.book_business_delivery(uuid,uuid,uuid,text,text,text,text,text,numeric,integer,integer,integer,text,text)" business_request_changed request_changed
unknown "public.cleanup_orphan_searching_rides()" searching_abandoned abandoned
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
