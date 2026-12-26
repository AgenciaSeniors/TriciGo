#!/usr/bin/env bash
# Rehearsal of migration 00846 (TG-445): the server sets the price of a pilot shipment.
#   supabase/tests/00846/run.sh none                                      -> must FAIL (exit 1)
#   supabase/tests/00846/run.sh supabase/migrations/00846_business_quotes.sql -> must PASS: migration twice
#     + tests, a CRLF copy, and broken copies the tests catch.
# No PostGIS needed. ../00845/lib.sh says how to connect.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
[ "$MIG" = none ] || MIG="$(cd "$(dirname "$MIG")" && pwd)/$(basename "$MIG")"
cd "$DIR" || exit 2  # scaffold.sql reads fare-cases.json from here
. "$DIR/../00845/lib.sh"
[ "$MIG" = none ] && red
green
crlf
broken "the clock of Cuba"            "P4"  "s/p_at AT TIME ZONE public.cuba_tz\(p_at\)/p_at AT TIME ZONE 'America\/New_York'/"
broken "the clock to the minute"      "P7"  "s/date_trunc\('minute', (.*)\) AS cuba/\1 AS cuba/"
broken "the order of the bands"       "P5"  's/> 0 THEN 0 ELSE 2 END\)  -- the order of 00780/> 0 THEN 2 ELSE 0 END)/'
broken "the filter of the zones"      "P1"  's/ AND pr.zone_id IS NULL$//'
broken "the minimum"                  "P2"  's/r.min_fare_cup\) \* w.x/0) * w.x/'
broken "the weather"                  "P9"  's/, r.min_fare_cup\) \* w.x\)/, r.min_fare_cup))/'
broken "the check of who belongs"     "W1"  's/ AND e.user_id = p_user_id AND e.is_active$//'
broken "the check of a blocked account" "W5"  's/ AND u.is_active$//'
broken "the check of the pilot"       "W6"  's/IF NOT public._business_pilot_enrolled\(p_account_id\) THEN/IF false THEN/'
broken "the REVOKE on the quotes"     "has SELECT on business_quotes" 's/^REVOKE ALL ON public.business_quotes.*$//'
broken "the REVOKE on the quoting"    "can call issue_business_quote" 's/^REVOKE ALL ON FUNCTION public.issue_business_quote.*$//'
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
