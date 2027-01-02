#!/usr/bin/env bash
# Rehearsal of one migration. Copy this folder to supabase/tests/<number>/ and fill scaffold.sql
# (the live objects the migration touches, copied from production) and tests.sql (checks that
# record what does not hold in rehearsal._t_fail, a schema of its own so the table never counts as
# one of the migration's objects in public).
#   supabase/tests/<number>/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/<number>/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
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
# 00777 only (A15, A16): a CRLF copy (pasted from Windows into the SQL Editor) applies twice and
# leaves the same bodies; over a body or a view nobody knows, the migration stops.
if [ "$MIG" != none ]; then
  NEG="${DB}_neg"
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  ko() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null; }
  BODIES="SELECT string_agg(proname || '=' || md5(prosrc), ',' ORDER BY proname) FROM pg_proc
          WHERE pronamespace = 'public'::regnamespace AND proname IN ('get_top_drivers', 'get_rides_by_day',
            'get_rides_by_service_type', 'get_rides_by_payment_method', 'get_peak_hours', 'get_driver_utilization',
            'get_platform_earnings', 'get_admin_dashboard_metrics', '_campaign_segment_user_ids', '_panel_real_rides')"
  want=$(db -c "$BODIES") || { echo "could not read the bodies"; exit 2; }

  fresh
  # Removed on every way out, also when the run is interrupted before the rm below.
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT
  sed 's/$/\r/' "$MIG" > "$CRLF"
  for pass in 1 2; do
    rc=0; neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
    [ "$rc" -eq 0 ] || ko "A15 a CRLF copy applies (pass $pass)"
  done
  rm -f "$CRLF"
  got=$(neg -c "$BODIES") || { echo "could not read the bodies ($NEG)"; exit 2; }
  [ "$got" = "$want" ] || ko 'A15 a CRLF copy leaves the same bodies'

  fresh
  neg -c "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_top_drivers(integer)'::regprocedure), 'LIMIT p_limit', 'LIMIT p_limit + 0'); END \$x\$" >/dev/null || { echo "could not change the body ($NEG)"; exit 2; }
  out=$(neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1 >/dev/null) && ko 'A16 an unknown body stops the migration'
  case "$out" in *"unknown body"*) ;; *) ko 'A16 the refusal names the unknown body' ;; esac
  [ "$(neg -c "SELECT count(*) FROM pg_proc WHERE proname = '_panel_real_rides'")" = 0 ] || ko 'A16 a refused migration leaves nothing'

  fresh
  neg -c "SET search_path = pg_catalog; CREATE OR REPLACE VIEW public.panel_driver_profiles WITH (security_barrier = true, security_invoker = false) AS $(neg -c "SET search_path = pg_catalog; SELECT replace(pg_get_viewdef('public.panel_driver_profiles'::regclass), 'LIMIT 1', 'LIMIT 2')")" >/dev/null || { echo "could not change the view ($NEG)"; exit 2; }
  out=$(neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1 >/dev/null) && ko 'A16b an unknown view stops the migration'
  case "$out" in *"unknown definition"*) ;; *) ko 'A16b the refusal names the unknown view' ;; esac
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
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
