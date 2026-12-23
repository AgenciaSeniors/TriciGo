#!/usr/bin/env bash
# Rehearsal of 00814: turning a service off stops new requests, not the rides already requested.
# scaffold.sql builds what the five functions read and write, with their production bodies;
# tests.sql takes the same rides through both, with the service on and off, and compares them.
#   supabase/tests/00814/run.sh none                         -> must FAIL (exit 1)
#   supabase/tests/00814/run.sh supabase/migrations/00814_requested_rides_outlive_their_service.sql
#     -> must PASS, with these proofs on fresh databases: a CRLF copy (pasted from Windows into the
#     SQL Editor) passes the same checks, and an unknown body of each function stops the migration
#     with nothing applied.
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
if [ "$MIG" != none ]; then
  MAIN="$DB"; TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  # The rest runs in databases of its own, from the scaffold.
  fresh() {
    DB="${MAIN}_$1"
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
    db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($DB)"; exit 2; }
  }
  gone() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1; }
  STATE="SELECT md5(string_agg(p.oid::regprocedure::text || md5(p.prosrc), ',' ORDER BY p.oid::regprocedure::text COLLATE \"C\")) || (SELECT count(*) FROM pg_trigger WHERE tgname = 'rides_service_on') FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace"

  fresh crlf
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || exit 2
  awk '{ sub(/\r$/, ""); printf "%s\r\n", $0 }' "$MIG" > "$TMP/crlf.sql"
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/crlf.sql" >/dev/null || { echo "FAIL the CRLF copy"; exit 1; }
  run_tests || { echo "FAIL tests.sql raised an error (CRLF copy)"; exit 1; }
  crlf_fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail ($DB)"; exit 2; }
  [ -z "$crlf_fails" ] || { echo "FAIL the CRLF copy: $crlf_fails"; exit 1; }
  gone

  for fn in 'accept_ride_v2(uuid,uuid)' 'admin_assign_ride_to_driver(uuid,uuid,text)' \
            'complete_ride_and_pay(uuid,uuid,integer,integer)' '_waypoint_pricing(uuid,double precision,double precision)' \
            '_write_ride_estimate_snapshot(public.rides,boolean)'; do
    fresh neg
    db -v fn="public.$fn" >/dev/null <<'SQL' || { echo "could not change the body ($DB)"; exit 2; }
SET ROLE postgres;
SELECT format('%s', replace(pg_get_functiondef(:'fn'::regprocedure), 'BEGIN', E'-- changed by somebody else\nBEGIN')) AS def \gset
:def
SQL
    before=$(db -c "$STATE") || exit 2
    if db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >"$TMP/neg.log" 2>&1; then echo "FAIL an unknown body of $fn was replaced"; exit 1; fi
    grep -q "00814: .*${fn%%(*}.* has an unknown body" "$TMP/neg.log" || { echo "FAIL another error than the unknown body of $fn: $(tail -1 "$TMP/neg.log")"; exit 1; }
    after=$(db -c "$STATE") || exit 2
    [ "$before" = "$after" ] || { echo "FAIL part of the migration stayed after refusing $fn"; exit 1; }
    gone
  done
  DB="$MAIN"
fi
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
