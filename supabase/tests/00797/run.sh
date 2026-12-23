#!/usr/bin/env bash
# Rehearsal of 00797 (the 50 km maximum of a ride counts its stops, TG-397). Needs PostGIS.
#   supabase/tests/00797/run.sh none                         -> scaffold + tests + races: must FAIL (exit 1)
#   supabase/tests/00797/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests + races: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# Run tests.sql. psql exits 3 when a statement of it raised an error (ON_ERROR_STOP): that is a
# result, and run_tests returns 3. Any other failure (2: the connection was lost; 1: psql could not
# run the file) means the rehearsal could not run, so it stops the script with exit 2 and the
# message on stderr: exit 1 with a FAIL line is what CI takes as the expected RED. Call it
# directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# Two real sessions on one ride: race <name> <ride> <first, holding the ride> <first, once the second
# waits> <second> <what the second must answer>. The first commits only after it sees the second
# stopped by a lock, so the race does not depend on how long a psql takes to start.
race() {
  local name="$1" ride="$2" out first i free answer rc
  out="$(mktemp)"
  PGAPPNAME=race_first db -c "BEGIN" -c "$3" -c "SELECT rehearsal.wait_for_second()" -c "$4" -c "COMMIT" >"$out" 2>&1 &
  first=$!
  for i in $(seq 1 200); do
    free=$(db -c "SELECT 1 FROM public.rides WHERE id = '$ride' FOR UPDATE SKIP LOCKED") || exit 2
    [ -z "$free" ] && break
    sleep 0.05
  done
  answer=$(PGAPPNAME=race_second db -c "$5" 2>&1); rc=$?
  answer=${answer//$'\r'/}; answer=${answer%%$'\n'*}
  wait "$first"; i=$?
  [ "$rc" -eq 0 ] && [ "$answer" = "$6" ] || fail "$name" "expected $6, got $answer"
  [ "$i" -eq 0 ] || fail "$name, the first session" "$(tr '\n' ' ' < "$out")"
  rm -f "$out"
}
fail() { db -v n="$1" -v d="$2" <<< "INSERT INTO rehearsal._t_fail VALUES (:'n', :'d');" || exit 2; }
expect() { db -v n="$1" -v w="$3" <<< "SELECT rehearsal.expect(:'n', ($2)::text, :'w');" >/dev/null || exit 2; }
stop() { echo "SELECT rehearsal.add_stops('a0000000-0000-4000-8000-000000000001', 'authenticated', '$1', $2, $3)"; }
races() {
  local r=b0000000-0000-4000-8000-00000000000
  # Each stop fits alone (38 and 42 km). Together the ride is 82 km.
  db -c "SELECT rehearsal.enforce('true')" >/dev/null || exit 2
  race "R1 of two stops sent at the same time, the second is refused" "${r}1" \
    "$(stop "${r}1" 1 20000)" "SELECT 1" "$(stop "${r}1" 2 -20000)" waypoint_too_far
  expect "R1 one stop is saved" "SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '${r}1'" 1
  # Switch off: both are saved and the second is measured with the first.
  db -c "SELECT rehearsal.enforce('false')" >/dev/null || exit 2
  race "R2 off: both stops are added" "${r}2" "$(stop "${r}2" 1 20000)" "SELECT 1" "$(stop "${r}2" 2 -20000)" ok
  expect "R2 off: the length of both is logged" "SELECT rehearsal.logged('${r}2')" "over_limit 82000"
  # The ride first and then the rest of it, the order of accept_ride_v2, cancel_ride, raise_ride_fare
  # and complete_ride_and_pay. A stop that wrote the fare before locking the ride would deadlock.
  db -c "SELECT rehearsal.enforce('true')" >/dev/null || exit 2
  race "R3 a stop waits for a change of its ride, with no deadlock" "${r}3" \
    "UPDATE public.rides SET estimated_fare_cup = 2000 WHERE id = '${r}3'" \
    "UPDATE public.ride_pricing_snapshots SET total = 2000 WHERE ride_id = '${r}3'" "$(stop "${r}3" 1 5000)" ok
}

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
races
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
