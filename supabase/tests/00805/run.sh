#!/usr/bin/env bash
# Rehearsal of 00805 (the two booking functions hand back only what the rider may read, TG-10).
#   supabase/tests/00805/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00805/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
MAIN="rehearsal_$(basename "$DIR")"
NEG="${MAIN}_neg"
DB="$MAIN"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" "$@"; }
# psql exits 3 when a statement raised an error: a result. Anything else: the rehearsal could not run.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

# 00773's scaffold needs PostGIS, which CI has. On a server without it, geography is a text domain: no
# check of this rehearsal reads a coordinate.
POSTGIS=$(admin -c "SELECT count(*) FROM pg_available_extensions WHERE name = 'postgis'") || { echo "no server"; exit 2; }
base() {
  if [ "${POSTGIS//$'\r'/}" = 1 ]; then cat "$DIR/../00773/scaffold.sql"
  else sed -e 's/^CREATE EXTENSION IF NOT EXISTS postgis;/CREATE DOMAIN public.geography AS text;/' \
           -e 's/geography(Point, 4326)/geography/' "$DIR/../00773/scaffold.sql"; fi
}
fresh() { # $1 database
  DB="$1"
  admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  base | db -f - >/dev/null || { echo "scaffold of 00773 failed ($DB)"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($DB)"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not prepare $DB"; exit 2; }
}
# $1 file, or - for stdin, in one transaction, as postgres: the owner, not a superuser. Returns 3 when
# the migration stopped, with what psql said in ERR.
apply() {
  local rc=0
  ERR=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" 2>&1 >/dev/null) || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "$ERR" >&2; echo "could not apply $1 (psql exited $rc)"; exit 2; }
  return "$rc"
}
error_line() { grep -m1 'ERROR' <<< "${ERR//$'\r'/}"; }
note() { DB="$MAIN" db -c "INSERT INTO rehearsal._t_fail VALUES (\$n\$$1\$n\$, \$n\$${2:-}\$n\$)" >/dev/null || { echo "could not write rehearsal._t_fail"; exit 2; }; }
# All the migration can change: the definition, the grants and the comment of the two functions.
functions() { db -c "SELECT string_agg(concat_ws(E'\n', pg_get_functiondef(p.oid), p.proacl, obj_description(p.oid, 'pg_proc')), E'\n' ORDER BY p.oid)
                     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'create_ride_with%'"; }

fresh "$MAIN"
if [ "$MIG" != none ]; then
  for pass in 1 2; do apply "$MIG" || { echo "$ERR"; echo "FAIL migration (pass $pass)"; exit 1; }; done
  installed=$(functions) || exit 2
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
ran=$(db -c "SELECT last_value FROM rehearsal.checks") || { echo "could not read rehearsal.checks"; exit 2; }
guards=0

# After GREEN, each on a fresh database: the migration stops, says why and leaves the functions alone.
# $1 what is wrong, $2 the SQL that makes it so, $3 what the migration has to say
stops() {
  local before now
  guards=$((guards + 1))
  fresh "$NEG"
  db -c "SET ROLE postgres" -c "$2" >/dev/null || { echo "could not prepare: $1"; exit 2; }
  before=$(functions) || exit 2
  if apply "$MIG"; then note "7 stops with $1" 'it was applied'
  elif ! grep -qF "$3" <<< "$ERR"; then note "7 stops with $1" "$(error_line)"; fi
  now=$(functions) || exit 2
  [ "$now" = "$before" ] || note "7 leaves the functions as they were with $1"
}
if [ "$MIG" != none ]; then
  delivery='create_ride_with_delivery(jsonb,jsonb,jsonb)'
  stop='create_ride_with_stops(jsonb,jsonb)'
  edited() { echo "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.$1'::regprocedure), 'BEGIN', E'BEGIN\n  -- edited by hand'); END \$x\$"; }
  stops "another body of $delivery" "$(edited "$delivery")" "00805: $delivery has a body this migration does not know"
  stops "another body of $stop" "$(edited "$stop")" "00805: $stop has a body this migration does not know"
  stops "no $delivery" "DROP FUNCTION public.$delivery" "00805: $delivery is missing, apply 00733 first"
  stops "no $stop" "DROP FUNCTION public.$stop" "00805: $stop is missing, apply 00773 first"
  stops 'a second create_ride_with_delivery' "CREATE FUNCTION public.create_ride_with_delivery(p_ride jsonb, p_delivery jsonb) RETURNS public.rides LANGUAGE sql AS 'SELECT NULL::public.rides'" \
    '00805: there are 2 functions named create_ride_with_delivery'
  stops 'a second create_ride_with_stops' "CREATE FUNCTION public.create_ride_with_stops(p_ride jsonb) RETURNS public.rides LANGUAGE sql AS 'SELECT NULL::public.rides'" \
    '00805: there are 2 functions named create_ride_with_stops'
  stops 'the dispatch trigger dropped' 'DROP TRIGGER trg_dispatch_on_delivery_details ON public.delivery_details' \
    '00805: trg_dispatch_on_delivery_details is missing or does not fire'
  stops 'the fare trigger of the stops disabled' 'ALTER TABLE public.ride_waypoints DISABLE TRIGGER trg_recalc_fare_on_waypoint_change' \
    '00805: trg_recalc_fare_on_waypoint_change is missing or does not fire'

  # Pasted from Windows into the SQL Editor: this migration, over bodies that were pasted that way too
  # and that anyone could execute.
  fresh "$NEG"
  db -c "SET ROLE postgres" -c "DO \$x\$ DECLARE f regprocedure; BEGIN
      FOREACH f IN ARRAY ARRAY['public.$delivery', 'public.$stop']::regprocedure[] LOOP
        EXECUTE replace(pg_get_functiondef(f), chr(10), chr(13) || chr(10));
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC, anon, service_role', f);
      END LOOP; END \$x\$" >/dev/null || { echo "could not prepare the CRLF bodies"; exit 2; }
  if ! apply - < <(sed 's/$/\r/' "$MIG"); then note '8 a CRLF copy applies over CRLF bodies' "$(error_line)"
  else
    now=$(functions) || exit 2
    [ "$now" = "$installed" ] || note '8 a CRLF copy installs the same functions as the file'
    run_tests || note '8 tests.sql runs on the CRLF copy'
    n=$(db -c "SELECT count(*) FROM rehearsal._t_fail") || { echo "could not read $NEG"; exit 2; }
    [ "${n//$'\r'/}" = 0 ] || note '8 the CRLF copy passes every check' "${n//$'\r'/} failed"
  fi
  admin -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
  DB="$MAIN"
fi

# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || nullif(detail, ''), '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS (${ran//$'\r'/} checks, and again over a CRLF copy; $guards guards)"
