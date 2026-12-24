#!/usr/bin/env bash
# Rehearsal of migration 00841 (on a split ride the "Viaje completado" push says the rider's own part).
# It does not need PostGIS. The scaffold and the checks of 00815 are part of it.
#   supabase/tests/00841/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00841/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests, then
#       copies with Windows line ends and the migration's own guards (N): must PASS
# mutants.sh, next to this file, breaks the migration on purpose and expects this script to notice.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
FN="'public.notify_ride_status_change()'::regprocedure"
TMP="$(mktemp -d)" || exit 2
trap 'rm -rf "$TMP"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
admin() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "SET client_min_messages = warning" "$@"; }
stop() { echo "$1" >&2; exit 2; }

# A fresh database with the scaffold and the failure table.
fresh() {
  admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || stop "could not create $DB"
  db -f "$DIR/scaffold.sql" >/dev/null || stop "scaffold failed"
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || stop "could not create rehearsal._t_fail"
}
# Apply a file in one transaction, as postgres: the scaffold's owner, not a superuser (as in production).
# psql exits 3 when the server raised an error, which is a result; anything else stops the rehearsal.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>"$TMP/err" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$TMP/err" >&2; stop "could not apply $1 (psql exited $rc)"; }
  return "$rc"
}
# Run tests.sql: the same rule. Called directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || stop "could not run tests.sql (psql exited $rc)"
  return "$rc"
}
# One value, without carriage returns, in $REPLY.
read_db() { REPLY=$(db -c "$1") || stop "could not read: $1"; REPLY=${REPLY//$'\r'/}; }
READ_FAILS="SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1"
READ_MD5="SELECT md5(prosrc) FROM pg_proc WHERE oid = $FN"
fails=()
note() { fails+=("$1"); }

fresh
if [ "$MIG" != none ]; then
  apply "$MIG" || { cat "$TMP/err" >&2; echo "FAIL migration (pass 1)"; exit 1; }
  read_db "SELECT xmin FROM pg_proc WHERE oid = $FN"; first="$REPLY"
  apply "$MIG" || { cat "$TMP/err" >&2; echo "FAIL migration (pass 2)"; exit 1; }
  read_db "SELECT xmin FROM pg_proc WHERE oid = $FN"
  [ "$REPLY" = "$first" ] || note "N0 the second run leaves the function alone"
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
read_db "$READ_FAILS"
while IFS= read -r line; do [ -z "$line" ] || note "$line"; done <<< "$REPLY"

if [ "$MIG" != none ]; then
  want=$(sed -nE "s/.*c_new_md5 +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  [ -n "$want" ] || stop "could not read c_new_md5 from $MIG"

  # The file $2 applies on what is in the database, passes every check and leaves the same body.
  passes() {
    if ! apply "$2"; then note "$1 applies: $(tr '\n' ' ' < "$TMP/err")"; return; fi
    run_tests || { note "$1: tests.sql raised an error"; return; }
    read_db "$READ_FAILS"; [ -z "$REPLY" ] || note "$1 passes the checks: ${REPLY//$'\n'/; }"
    read_db "$READ_MD5"; [ "$REPLY" = "$want" ] || note "$1 leaves the body $want: $REPLY"
  }
  # The migration stops with the message $2 and leaves the function as it was.
  refuses() {
    read_db "SELECT xmin FROM pg_proc WHERE proname = 'notify_ride_status_change'"; local was="$REPLY"
    if apply "$MIG"; then note "$1 stops the migration (it applied)"; return; fi
    grep -qF -- "$2" "$TMP/err" || note "$1 stops the migration with its own message: $(tr '\n' ' ' < "$TMP/err")"
    read_db "SELECT xmin FROM pg_proc WHERE proname = 'notify_ride_status_change'"
    [ "$REPLY" = "$was" ] || note "$1 leaves the function as it was"
  }
  setup() { db "$@" >/dev/null || stop "could not prepare a negative test"; }

  # N1: a copy of the migration pasted from Windows.
  fresh
  sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
  passes "N1 a CRLF copy" "$TMP/crlf.sql"

  # N2: the live body carries Windows line ends (somebody created the function again from Windows).
  fresh
  setup -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef($FN), chr(10), chr(13) || chr(10)); END \$x\$"
  read_db "SELECT position(chr(13) IN prosrc) > 0 FROM pg_proc WHERE oid = $FN"
  [ "$REPLY" = t ] || stop "N2 did not get a body with carriage returns"
  passes "N2 a live body with carriage returns" "$MIG"

  # N3: a body the migration does not know.
  fresh
  setup -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.notify_ride_status_change() RETURNS trigger
            LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN RETURN NEW; END; \$f\$"
  refuses "N3 an unknown body" "has a body this migration does not know"

  # N4: the body 00739 leaves: 00815 is not applied yet, and it would stop after this one.
  fresh
  setup -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(replace(replace(pg_get_functiondef($FN),
      '(\"2,974 TriciCoin\"):', '(\"2,974 TRC\"):'), ''' TriciCoin''', ''' TRC'''),
      E'no dollar sign.\n        -- 00815: on a ride paid with the wallet the unit is called TriciCoin, never TRC (TG-469).',
      'no dollar sign, TRC on a ride paid with TriciCoin.'); END \$x\$"
  read_db "$READ_MD5"
  [ "$REPLY" = eefb6e1502eac914e34cc84fdb280dc3 ] || stop "N4 did not get the body 00739 leaves"
  refuses "N4 the body before 00815" "apply 00815 first"

  # N5: a client that can execute the function.
  for role in anon authenticated; do
    fresh
    setup -c "GRANT EXECUTE ON FUNCTION public.notify_ride_status_change() TO $role"
    refuses "N5 $role allowed to execute the function" "a client can execute"
  done

  # N6: a function that lost SECURITY DEFINER, its search_path or its owner.
  fresh
  setup -c "ALTER FUNCTION public.notify_ride_status_change() SECURITY INVOKER"
  refuses "N6 a SECURITY INVOKER function" "must be owned by postgres and SECURITY DEFINER"
  fresh
  setup -c "ALTER FUNCTION public.notify_ride_status_change() RESET search_path"
  refuses "N6 a function without its search_path" "must be owned by postgres and SECURITY DEFINER"
  fresh
  apply "$MIG" || stop "N6 could not apply the migration"
  setup -c "ALTER FUNCTION public.notify_ride_status_change() OWNER TO service_role"
  refuses "N6 a function of another owner" "must be owned by postgres and SECURITY DEFINER"

  # N7: the function is not there.
  fresh
  setup -c "DROP FUNCTION public.notify_ride_status_change() CASCADE"
  refuses "N7 a missing function" "is missing"
fi

admin -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ "${#fails[@]}" -gt 0 ]; then
  printf 'FAIL %s\n' "${fails[@]}"
  exit 1
fi
echo "PASS"
