#!/usr/bin/env bash
# What tests.sql cannot do in one session: two offers of a driver that change at once, a profile that is
# busy while the migration runs, a body nobody expects and a copy of the file with Windows line ends.
#   supabase/tests/00853/extra.sh supabase/migrations/00853_acceptance_rate_own_answers.sql
# run.sh calls it after its own checks. Exit 0 pass, 1 a check failed, 2 it could not run.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: extra.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")_x"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
migrate() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>"$TMP/err"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null 2>&1 || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
}
bad=0
check() { # name, got, want
  [ "$2" = "$3" ] || { echo "FAIL $1: got '$2', expected '$3'"; bad=1; }
}
# until_true <sql that prints t>: up to 10 s.
until_true() {
  for _ in $(seq 1 100); do [ "$(db -c "$1")" = t ] && return 0; sleep 0.1; done
  echo "never happened: $1"; exit 2
}
rates() { db -c "SELECT string_agg(COALESCE(acceptance_rate::text, '-'), ' ' ORDER BY id) FROM public.driver_profiles"; }
D2=00000000-0000-4000-8000-000000000002

# ── Two offers of one driver change at the same time ──
# Driver 4 has 1 accepted of 5. Two more are accepted by two sessions: the second waits for the profile
# and has to count the offer the first one saved meanwhile.
fresh; migrate "$MIG" || { echo "FAIL the migration did not run"; cat "$TMP/err"; exit 1; }
D4=00000000-0000-4000-8000-000000000004
db -c "SELECT public.t_offers('$D4', 'pending', 2)" >/dev/null
read -r A B <<< "$(db -c "SELECT string_agg(id::text, ' ') FROM public.ride_offers WHERE driver_profile_id = '$D4' AND status = 'pending'")"
db -c "SET application_name = 'first'" -c "BEGIN" -c "UPDATE public.ride_offers SET status = 'accepted' WHERE id = '$A'" \
   -c "DO \$\$ BEGIN FOR i IN 1..100 LOOP PERFORM pg_stat_clear_snapshot(); EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'second' AND wait_event_type = 'Lock'); PERFORM pg_sleep(0.1); END LOOP; END \$\$" \
   -c "COMMIT" >/dev/null &
first=$!
until_true "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'first' AND query LIKE 'DO %')"
db -c "SET application_name = 'second'" -c "UPDATE public.ride_offers SET status = 'accepted' WHERE id = '$B'" >/dev/null
wait "$first"
check "X1 two offers at once: 3 accepted of 7" "$(db -c "SELECT acceptance_rate FROM public.driver_profiles WHERE id = '$D4'")" "42.9"

# ── A profile is busy when the migration gets to it ──
# hold <seconds>: a session keeps driver 2's profile, as a heartbeat or an accepted ride would.
hold() {
  db -c "SET application_name = 'holder'" -c "BEGIN" -c "UPDATE public.driver_profiles SET last_heartbeat_at = now() WHERE id = '$D2'" \
     -c "SELECT pg_sleep($1)" -c "COMMIT" >/dev/null &
  holder=$!
  until_true "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder' AND query LIKE 'SELECT pg_sleep%')"
}
fresh; hold 0.4
migrate "$MIG"; check "X2 busy for a moment: it goes back to it" "$?" 0
wait "$holder"
check "X3 and every profile is right" "$(rates)" "- 50.0 - 20.0 - - 100.0"

fresh; before="$(rates)"; hold 5
SECONDS=0; migrate "$MIG"; check "X4 busy the whole time: it gives up" "$([ $? -ne 0 ] && grep -c 'were busy the whole time' "$TMP/err")" 1
check "X5 it does not hold the other profiles for long" "$([ "$SECONDS" -le 3 ] && echo yes || echo "$SECONDS s")" yes
wait "$holder"
check "X6 and nothing changed" "$(rates)" "$before"
check "X7 also not the functions" "$(db -c "SELECT to_regprocedure('public._driver_acceptance_rate(uuid)') IS NULL")" t

# ── A body nobody expects ──
for fn in "tg_ride_offer_refresh_acceptance()" "_reopen_ride_offers(uuid,uuid)" "tg_driver_profiles_protect_insert()"; do
  fresh
  db -c "DO \$\$ BEGIN EXECUTE replace(pg_get_functiondef('public.$fn'::regprocedure), 'BEGIN', E'BEGIN\n  -- changed by someone else'); END \$\$" >/dev/null
  migrate "$MIG"; check "X8 $fn changed meanwhile: it stops" "$([ $? -ne 0 ] && grep -c 'has an unknown body' "$TMP/err")" 1
  check "X9 $fn changed meanwhile: nothing changed" "$(rates)" "$before"
done

# ── The file with Windows line ends ──
fresh; sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
migrate "$TMP/crlf.sql"; check "X10 a CRLF copy runs" "$?" 0
check "X11 with the same result" "$(rates)" "- 50.0 - 20.0 - - 100.0"
exit "$bad"
