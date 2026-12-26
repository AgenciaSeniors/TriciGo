#!/usr/bin/env bash
# TG-33. Disposable local Postgres + PostGIS only. none -> RED; twice + fresh CRLF -> GREEN.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00870
TMP="$(mktemp -d)"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
fresh() {
 "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || exit 2
 db -f "$DIR/scaffold.sql" >"$TMP/scaffold" 2>&1 || { cat "$TMP/scaffold"; echo 'scaffold failed'; exit 2; }
}
apply() { db -1 -c 'SET SESSION AUTHORIZATION postgres' -f "$1" >"$TMP/apply" 2>&1; }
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
 # On each hash fence, modifying just that body must abort and roll the transaction back.
 while IFS= read -r fn; do
  {
   echo 'BEGIN; SET LOCAL ROLE postgres;'
   echo "DO \$x\$ DECLARE p regprocedure := '$fn'; s text; BEGIN SELECT prosrc INTO s FROM pg_proc WHERE oid=p; EXECUTE replace(pg_get_functiondef(p),s,E'-- unreviewed body\n'||s); END \$x\$;"
   printf '\\i %s\n' "'$MIG'"
  } >"$TMP/unknown.sql"
  if db -f "$TMP/unknown.sql" >"$TMP/guard" 2>&1; then echo "FAIL unknown body accepted: $fn"; exit 1; fi
  grep -q '00870: .*unknown' "$TMP/guard" || { cat "$TMP/guard"; echo "FAIL wrong rejection: $fn"; exit 1; }
 done <<'FUNCTIONS'
public._business_quote_fare(text,integer,integer,double precision,double precision,timestamptz)
public.issue_business_quote(uuid,uuid,text,double precision,double precision,double precision,double precision,integer,integer,text)
public._reprice_scheduled_ride(uuid)
public.tg_rides_scheduled_quote()
public.get_weather_surge()
FUNCTIONS
fi
suite
if [ "$MIG" != none ]; then
 fresh
 sed 's/\r$//; s/$/\r/' "$MIG" >"$TMP/crlf.sql"
 apply "$TMP/crlf.sql" && apply "$TMP/crlf.sql" || { cat "$TMP/apply"; echo 'FAIL CRLF'; exit 1; }
 suite
fi
echo PASS
