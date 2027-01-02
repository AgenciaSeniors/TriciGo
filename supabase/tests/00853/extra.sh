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
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when the migration raised an error; any other failure is of the connection or of the machine.
migrate() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>"$TMP/err" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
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
D1=00000000-0000-4000-8000-000000000001  # his phone is not reporting, and his rate changes
D2=00000000-0000-4000-8000-000000000002  # connected
D3=00000000-0000-4000-8000-000000000003
D4=00000000-0000-4000-8000-000000000004
RIGHT="- 50.0 - 20.0 - - 100.0 50.0 71.4"

# ── Two offers of one driver change at the same time ──
# Driver 4 has 1 accepted of 5. Two more are accepted by two sessions: the second waits for the profile
# and has to count the offer the first one saved meanwhile.
fresh; migrate "$MIG" || { echo "FAIL the migration did not run"; cat "$TMP/err"; exit 1; }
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
# hold <seconds> <sql>: a session keeps a row or a table, as a heartbeat or an accepted ride would.
hold() {
  db -c "SET application_name = 'holder'" -c "BEGIN" -c "$2" -c "SELECT pg_sleep($1)" -c "COMMIT" >/dev/null &
  holder=$!
  until_true "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'holder' AND query LIKE 'SELECT pg_sleep%')"
}
touch_row() { echo "UPDATE public.driver_profiles SET rating_avg = rating_avg WHERE id = '$1'"; }
fresh; hold 0.3 "$(touch_row $D2)"
migrate "$MIG"; check "X2 busy for a moment: it goes back to it" "$?" 0
wait "$holder"
check "X3 and every profile is right" "$(rates)" "$RIGHT"

fresh; before="$(rates)"; hold 5 "$(touch_row $D2)"
SECONDS=0; migrate "$MIG"; check "X4 busy the whole time: it gives up" "$([ $? -ne 0 ] && grep -c 'were busy the whole time' "$TMP/err")" 1
check "X5 it does not hold the other profiles for long" "$([ "$SECONDS" -le 3 ] && echo yes || echo "$SECONDS s")" yes
wait "$holder"
check "X6 and nothing changed" "$(rates)" "$before"
check "X7 also not the functions nor the table" "$(db -c "SELECT to_regprocedure('public._driver_acceptance_rate(uuid)') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.ride_offers'::regclass AND attname = 'not_taken_at')")" t

# An offline driver's profile is busy: a connected one does not wait for the retries, and neither does a ride.
fresh; db -c "UPDATE public.driver_profiles SET last_heartbeat_at = now() - interval '1 minute' WHERE id = '$D3'"
hold 5 "$(touch_row "$D1")"
migrate "$MIG" & migration=$!
until_true "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE '%DO \$history\$%')"
sleep 0.3
check "X13 the heartbeat of a connected driver goes through meanwhile" \
  "$(db -c "SET lock_timeout = '100ms'" -c "$(touch_row $D2) RETURNING 'yes'" 2>&1)" yes
check "X22 also the one of a driver whose phone reported a minute ago" \
  "$(db -c "SET lock_timeout = '100ms'" -c "$(touch_row $D3) RETURNING 'yes'" 2>&1)" yes
check "X14 and he takes a ride" "$(db -c "SET lock_timeout = '100ms'" \
  -c "UPDATE public.ride_offers SET status = 'accepted' WHERE driver_profile_id = '$D2' AND status = 'pending' RETURNING 'yes'" 2>&1)" yes
check "X15 and the migration was still trying" "$(kill -0 "$migration" 2>/dev/null && echo yes)" yes
wait "$migration"; check "X18 it gives up too" "$([ $? -ne 0 ] && grep -c "were busy the whole time" "$TMP/err")" 1
wait "$holder"

# A ride is being taken and needs a profile the migration has already written, while it wants the table the
# ride has written. The migration has to give up, never the ride. $1: how long the first pass is kept busy, so
# that the ride has been waiting for a while when the migration gets to the table.
wait_until_written="DO \$\$ BEGIN
  FOR i IN 1..1000 LOOP
    BEGIN
      PERFORM 1 FROM public.driver_profiles WHERE id = '$D1' FOR NO KEY UPDATE SKIP LOCKED;
      EXIT WHEN NOT FOUND;
      RAISE EXCEPTION USING ERRCODE = 'P0099';  -- it is still free: let go of it
    EXCEPTION WHEN SQLSTATE 'P0099' THEN PERFORM pg_sleep(0.01);
    END;
  END LOOP;
END \$\$"
ride_meanwhile() {
  local ride holder2="" got
  fresh
  if [ "$1" != 0 ]; then hold "$1" "$(touch_row "$D3")"; holder2=$holder; fi
  db -c "SET application_name = 'ride'" -c "BEGIN" -c "SELECT count(*) FROM (SELECT 1 FROM public.ride_offers WHERE driver_profile_id = '$D1' FOR UPDATE) o" \
     -c "$wait_until_written" \
     -c "UPDATE public.ride_offers SET status = 'expired' WHERE driver_profile_id = '$D1'" -c "COMMIT" >"$TMP/ride" 2>&1 & ride=$!
  until_true "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'ride' AND query LIKE 'DO %')"
  migrate "$MIG"; got=$?
  check "X19 ($1) a ride needs a profile it holds: it gives up" "$([ $got -ne 0 ] && grep -c 'run it again' "$TMP/err")" 1
  wait "$ride"; check "X20 ($1) and the ride goes on" "$? $(grep -c deadlock "$TMP/ride")" "0 0"
  [ -z "$holder2" ] || wait "$holder2"
  migrate "$MIG"; check "X21 ($1) the next time it runs" "$?" 0
}
for busy in 0 0.4 0.9 1.4; do ride_meanwhile "$busy"; done

# Something else holds the table: it does not queue in front of everybody.
for hold_what in "LOCK TABLE public.driver_profiles IN SHARE UPDATE EXCLUSIVE MODE" "SELECT count(*) FROM public.ride_offers"; do
  fresh; hold 5 "$hold_what"
  SECONDS=0; migrate "$MIG"; check "X16 $hold_what: it stops" "$([ $? -ne 0 ] && grep -cE 'lock timeout|ride_offers was busy' "$TMP/err")" 1
  check "X17 within a second" "$([ "$SECONDS" -le 2 ] && echo yes || echo "$SECONDS s")" yes
  wait "$holder"
done

# ── A body nobody expects ──
for fn in "tg_ride_offer_refresh_acceptance()" "tg_driver_profiles_protect_insert()"; do
  fresh
  db -c "DO \$\$ BEGIN EXECUTE replace(pg_get_functiondef('public.$fn'::regprocedure), 'BEGIN', E'BEGIN\n  -- changed by someone else'); END \$\$" >/dev/null
  migrate "$MIG"; check "X8 $fn changed meanwhile: it stops" "$([ $? -ne 0 ] && grep -c 'has an unknown body' "$TMP/err")" 1
  check "X9 $fn changed meanwhile: nothing changed" "$(rates)" "$before"
done

# ── The file statement by statement, by a client that goes on after an error ──
# With a profile busy the column is never added. Nothing half done may stay: a driver can still answer.
fresh; hold 5 "$(touch_row "$D1")"
"$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1
wait "$holder"
check "X23 a driver still answers his offer" "$(db -c "UPDATE public.ride_offers SET status = 'accepted' WHERE driver_profile_id = '$D2' AND status = 'pending' RETURNING 'yes'" 2>&1)" yes
migrate "$MIG"; check "X24 and the file runs whole afterwards" "$?" 0

# ── The file with Windows line ends ──
fresh; sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
migrate "$TMP/crlf.sql"; check "X10 a CRLF copy runs" "$?" 0
got=$(rates) || { echo "could not read what the CRLF copy left" >&2; exit 2; }
check "X11 with the same result" "$got" "$RIGHT"
got=$(db -c "SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND position(chr(13) IN prosrc) > 0") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
check "X12 and no carriage return in a body" "$got" 0
exit "$bad"
