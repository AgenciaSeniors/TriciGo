#!/usr/bin/env bash
# Rehearsal of 00857 (the acceptance rate counts what the driver did). Contract: supabase/tests/README.md.
#   supabase/tests/00857/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00857/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# Connection: PGHOST, PGPORT, PGUSER, PGBIN, as in supabase/tests/_template/run.sh.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# As postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG"; }
# A value from the database, without carriage returns. A failed read stops the script.
value() { local out; out=$(db -c "$1") || { echo "could not read: $1" >&2; exit 2; }; printf '%s' "${out//$'\r'/}"; }

FAILED=0
if [ "$MIG" != none ]; then
  # A body the migration does not know stops it, and leaves nothing half done.
  fresh
  db -c "DO \$\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_ride_offer_refresh_acceptance()'::regprocedure), 'v_total = 0', 'v_total < 1'); END \$\$" >/dev/null || exit 2
  err=$(apply 2>&1) && { echo "FAIL G1 an unknown body of the trigger did not stop the migration"; FAILED=1; }
  case "$err" in *"unexpected body of public.tg_ride_offer_refresh_acceptance()"*) ;; *) echo "FAIL G1 it stopped for another reason: $err"; FAILED=1;; esac
  [ "$(value "SELECT count(*) FROM information_schema.columns WHERE table_name = 'ride_offers' AND column_name = 'not_taken_at'")" = 0 ] || { echo "FAIL G1 it left the column behind"; FAILED=1; }
fi

fresh
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    apply >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

# Two offers of one driver closed at the same time by two sessions: the second waits for the first and
# counts it. The first commits once the second is waiting for a lock, so nothing depends on timing.
db -c "SELECT stub.new_driver('race'), stub.accepted_before('race', 4), stub.offer('race a', 'race'), stub.offer('race b', 'race')" >/dev/null || { echo "could not set up the race"; exit 2; }
PGAPPNAME=race_first db -c "BEGIN; SELECT stub.refuse('race a', 'race');
  DO \$\$ BEGIN FOR i IN 1..200 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'race_second' AND wait_event_type = 'Lock');
    PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; COMMIT;" >/dev/null 2>&1 &
first=$!
PGAPPNAME=race_second db -c "DO \$\$ BEGIN FOR i IN 1..200 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = 'race_first' AND l.relation = 'public.driver_profiles'::regclass AND l.mode = 'RowExclusiveLock');
    PERFORM pg_sleep(0.05); PERFORM pg_stat_clear_snapshot(); END LOOP; END \$\$; SELECT stub.refuse('race b', 'race');" >/dev/null 2>&1 &
second=$!
wait "$first" "$second"
r=$(value "SELECT COALESCE(acceptance_rate::text, 'NULL') FROM public.driver_profiles WHERE id = stub.driver('race')") || exit 2
[ "$r" = 66.7 ] || { echo "FAIL C1 two offers closed at once: got $r, want 66.7"; FAILED=1; }

# psql exits 3 when a statement of tests.sql raised an error: that is a result. Any other failure
# (2: the connection was lost) is not a test result and must not pass for a RED.
rc=0; db -f "$DIR/tests.sql" >/dev/null || rc=$?
[ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
[ "$rc" -eq 0 ] || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # Applied once more over the offers of the tests: it must not mark any of them again (A1 looks like
  # an expired offer by its times) nor change any rate.
  before=$(value "SELECT md5(string_agg(id::text || coalesce(acceptance_rate::text, '-'), ',' ORDER BY id)) || (SELECT count(not_taken_at) FROM public.ride_offers) FROM public.driver_profiles") || exit 2
  apply >/dev/null || { echo "FAIL migration (after the tests)"; exit 1; }
  after=$(value "SELECT md5(string_agg(id::text || coalesce(acceptance_rate::text, '-'), ',' ORDER BY id)) || (SELECT count(not_taken_at) FROM public.ride_offers) FROM public.driver_profiles") || exit 2
  [ "$before" = "$after" ] || { echo "FAIL I1 running it again changed offers or rates"; FAILED=1; }
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(value "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || exit 2
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  FAILED=1
fi
[ "$FAILED" -eq 0 ] || exit 1
echo "PASS"
