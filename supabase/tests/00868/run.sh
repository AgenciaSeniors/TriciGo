#!/usr/bin/env bash
# TG-90. Use a disposable local cluster. none -> RED; migration twice -> GREEN.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00868
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
fresh() {
 "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || exit 2
 db -f "$DIR/scaffold.sql" >"$TMP/scaffold" 2>&1 || { cat "$TMP/scaffold"; echo 'scaffold failed'; exit 2; }
}
# 3 is an error that the migration raised; any other failure is of the connection or of the machine.
apply() {
 local rc=0
 db -1 -c 'SET SESSION AUTHORIZATION postgres' -f "$1" >"$TMP/apply" 2>&1 || rc=$?
 [ "$rc" = 0 ] || [ "$rc" = 3 ] || { cat "$TMP/apply"; echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
 return "$rc"
}
suite() {
 db -c 'CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail(name text,detail text); GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT,SELECT ON rehearsal._t_fail TO PUBLIC' >/dev/null || exit 2
 local rc=0
 db -f "$DIR/tests.sql" >"$TMP/tests" 2>&1 || rc=$?
 [ "$rc" = 0 ] || [ "$rc" = 3 ] || { cat "$TMP/tests"; echo "could not run tests.sql ($rc)"; exit 2; }
 [ "$rc" = 0 ] || { cat "$TMP/tests"; echo 'FAIL tests.sql raised an error'; exit 1; }
 found=$(db -c "SELECT name||coalesce(': '||detail,'') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || exit 2
 found=${found//$'\r'/}
 [ -z "$found" ] || { while IFS= read -r line; do echo "FAIL $line"; done <<< "$found"; exit 1; }
}
fresh
if [ "$MIG" != none ]; then
 for pass in 1 2; do apply "$MIG" || { cat "$TMP/apply"; echo "FAIL migration pass $pass"; exit 1; }; done
fi
suite
if [ "$MIG" != none ]; then
 # A Windows copy must leave the same bodies and pass all behavior checks.
 fresh
 sed 's/\r$//; s/$/\r/' "$MIG" >"$TMP/crlf.sql"
 for pass in 1 2; do apply "$TMP/crlf.sql" || { cat "$TMP/apply"; echo "FAIL CRLF pass $pass"; exit 1; }; done
 crlf=$(db -c "SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND position(chr(13) IN prosrc)>0") || { echo 'could not read the bodies of the CRLF copy' >&2; exit 2; }
 [ "${crlf//$'\r'/}" = 0 ] || { echo 'FAIL CRLF body'; exit 1; }
 suite
 # Each md5 fence must independently reject an unknown body, atomically.
 while IFS= read -r fn; do
  fresh
  db -c "SET ROLE postgres; DO \$fn\$ DECLARE p regprocedure := '$fn'; s text; BEGIN SELECT prosrc INTO s FROM pg_proc WHERE oid=p; EXECUTE replace(pg_get_functiondef(p),s,E'-- unreviewed body\n'||s); END \$fn\$;" >/dev/null || exit 2
  if apply "$MIG"; then echo "FAIL unknown body accepted: $fn"; exit 1; fi
  grep -q '00868: .*unknown body' "$TMP/apply" || { cat "$TMP/apply"; echo "FAIL wrong rejection: $fn"; exit 1; }
  clean=$(db -c "SELECT to_regclass('public.scheduled_ride_quotes') IS NULL") || { echo "could not read what was left: $fn" >&2; exit 2; }
  [ "${clean//$'\r'/}" = t ] || { echo "FAIL partial migration: $fn"; exit 1; }
 done <<'FUNCTIONS'
public.activate_scheduled_rides()
public.admin_offer_ride_to_driver(uuid,uuid)
public.admin_assign_ride_to_driver(uuid,uuid,text)
public.cancel_ride(uuid,text)
public.notify_scheduled_ride_riders()
public.cancel_scheduled_ride(uuid,text)
public.cancel_ride(uuid,text,public.ride_status,uuid,timestamptz)
public.recalc_ride_estimate_with_waypoints(uuid)
public._write_ride_estimate_snapshot(public.rides,boolean)
public.get_weather_surge()
public.tg_rides_validate_promo_discount()
FUNCTIONS
fi
echo PASS
