#!/usr/bin/env bash
# Rehearsal of 00817 (the breakdown and the language of the ride receipt e-mail), copied from
# supabase/tests/_template/.
# The checks complete rides the way complete_ride_and_pay does (the payment is written after the
# completion, in the same transaction) and compare what was queued with payloads.json, the same file
# supabase/functions/_shared/ride-receipt-charge.test.ts turns into e-mails.
#   supabase/tests/00817/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00817/run.sh supabase/migrations/00817_ride_receipt_email_breakdown.sql -> scaffold + migration twice + tests: must PASS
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
  db -v payloads="$(cat "$DIR/payloads.json")" -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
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

# T7: another session holds one of the tables the breakdown reads. statement_timeout does not run
# during a COMMIT, so only the function's own lock_timeout keeps the charge from waiting for it.
db <<'SQL' || { echo "could not prepare the ride of T7"; exit 2; }
INSERT INTO public.rides (id, customer_id, status, service_type, dropoff_address, estimated_fare_cup)
VALUES ('b0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 'in_progress', 'moto_standard', 'B10', 1000);
INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, base_fare, per_km_rate, per_minute_rate, distance_m, duration_s, subtotal, total)
VALUES ('b0000000-0000-4000-8000-000000000010', 'estimate', 300, 200, 10, 1000, 100, 1000, 1000);
SQL
db -c "BEGIN" -c "LOCK TABLE public.zones IN ACCESS EXCLUSIVE MODE" -c "SELECT pg_sleep(6)" -c "COMMIT" >/dev/null &
holder=$!
for _ in $(seq 1 50); do
  held=$(db -c "SELECT count(*) FROM pg_locks WHERE relation = 'public.zones'::regclass AND mode = 'AccessExclusiveLock' AND granted") || { echo "could not read pg_locks"; exit 2; }
  [ "$held" = 1 ] && break
  sleep 0.1
done
[ "$held" = 1 ] || { echo "the zones table was never locked"; exit 2; }
db >/dev/null 2>&1 <<'SQL' || { echo "could not complete a ride with zones locked"; exit 2; }
SELECT extract(epoch FROM clock_timestamp()) AS started \gset
UPDATE public.rides SET status = 'completed', completed_at = now(), final_fare_cup = 1000 WHERE id = 'b0000000-0000-4000-8000-000000000010';
INSERT INTO rehearsal._t_fail
SELECT 'T7 a locked table does not hold the charge, and the receipt goes short',
       round((extract(epoch FROM clock_timestamp()) - :started)::numeric, 1) || ' s, ' ||
       coalesce((SELECT body::text FROM net.http_request_queue WHERE body->'data'->>'dropoff_address' = 'B10'), 'no e-mail')
WHERE extract(epoch FROM clock_timestamp()) - :started > 3
   OR NOT EXISTS (SELECT 1 FROM net.http_request_queue
                  WHERE body->'data'->>'dropoff_address' = 'B10' AND NOT body->'data' ? 'charge');
SQL
wait "$holder"
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
