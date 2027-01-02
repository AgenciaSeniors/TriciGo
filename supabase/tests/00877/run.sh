#!/usr/bin/env bash
# Rehearsal of 00877 (TG-33, the reminder to offline drivers goes only near the pickup), from
# supabase/tests/_template, plus negative runs of the migration's own checks and a CRLF copy. Needs PostGIS.
#   supabase/tests/00877/run.sh none                                                    -> must FAIL (exit 1)
#   supabase/tests/00877/run.sh supabase/migrations/00877_reactivation_push_radius.sql  -> migration twice + tests: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
MAIN="rehearsal_$(basename "$DIR")"; DB="$MAIN"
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
OUT="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$OUT"' EXIT

fresh() { # $1, an empty database with the scaffold. It stays as the current one.
  DB="$1"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# In one transaction (as a migration runs) and as postgres, the owner, which is not a superuser (as in
# production). As run_tests: 3 is an error the migration raised, any other failure is exit 2. Never inside $( ).
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >"$OUT/apply" 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$OUT/apply" >&2; echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
record() { local was="$DB" why="${2:-}"; DB="$MAIN"; db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', '${why//\'/}')" >/dev/null || { echo "could not record a failure" >&2; exit 2; }; DB="$was"; }
# Sets GOT to the answer of a query of one value.
ask() { GOT=$(db -c "$1") || { echo "could not read $DB" >&2; exit 2; }; GOT=${GOT//$'\r'/}; }

fresh "$MAIN"
if [ "$MIG" != none ]; then
  for pass in 1 2; do apply "$MIG" || { cat "$OUT/apply"; echo "FAIL migration (pass $pass)"; exit 1; }; done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # N: the migration refuses, by itself, what it should not touch or would leave half done, and then it
  # leaves nothing behind. $1 name, $2 text the error has to carry, $3 SQL before (as postgres), $4 sed over a copy.
  LEFT="SELECT concat_ws(' ', md5(prosrc), proconfig[1], proacl::text, to_regprocedure('public._province_iso_from_value(text)') IS NULL,
               (SELECT count(*) FROM public.platform_config)) FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'"
  refuses() {
    fresh "${MAIN}_neg"
    db -c "SET ROLE postgres; $3" >/dev/null || { echo "could not prepare $1"; exit 2; }
    sed "$4" "$MIG" > "$OUT/copy.sql"
    if [ -n "$4" ] && cmp -s "$OUT/copy.sql" "$MIG"; then record "$1" "the edit changed nothing"; return; fi
    ask "$LEFT"; local before="$GOT"
    if apply "$OUT/copy.sql"; then record "$1" "it was applied"; return; fi
    grep -qF -- "$2" "$OUT/apply" || record "$1" "$(grep -m1 ERROR "$OUT/apply")"
    ask "$LEFT"; [ "$GOT" = "$before" ] || record "$1" "it left something behind"
  }
  body="DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.notify_offline_drivers_for_searching_rides()'::regprocedure), 'dp.match_score > 10', 'dp.match_score > 11'); END \$x\$"
  refuses "N1 refuses a body it does not know" "has an unknown body" "$body" ""
  refuses "N2 refuses to end with the reminder open to the apps" "a client can execute notify_offline_drivers_for_searching_rides" \
    "GRANT EXECUTE ON FUNCTION public.notify_offline_drivers_for_searching_rides() TO authenticated" ""
  refuses "N3 refuses to end with the helper open to the apps" "a client can execute _province_iso_from_value" "" "/^REVOKE ALL ON FUNCTION public._province_iso_from_value/d"
  refuses "N4 refuses a text that is not there once" "is in the live body 0 times, not once" "" "s/outside their reactivation cooldown. No geographic/outside their cooldown. No geographic/"
  refuses "N5 refuses to leave another body" "not the body it should leave" "" "s/r2.pickup_location, v_radius_m)/r2.pickup_location, v_radius_m + 1)/"
  refuses "N6 refuses to leave another pair of provinces" "not the body it should leave" "" "s/WHEN 'matanzas' THEN 'CU-04'/WHEN 'matanzas' THEN 'CU-05'/"
  refuses "N7 refuses a reminder with another search_path" "lost SECURITY DEFINER or its search_path" "ALTER FUNCTION public.notify_offline_drivers_for_searching_rides() SET search_path TO public" ""

  # N8: a number saved in the panel stays, also when the migration runs again.
  fresh "${MAIN}_neg"
  apply "$MIG" || record "N8 it applies" "$(grep -m1 ERROR "$OUT/apply")"
  db -c "UPDATE public.platform_config SET value = '\"45\"' WHERE key = 'reactivation_push_radius_km'" >/dev/null || { echo "could not save the number"; exit 2; }
  apply "$MIG" || record "N8 it applies again" "$(grep -m1 ERROR "$OUT/apply")"
  ask "SELECT value #>> '{}' FROM public.platform_config WHERE key = 'reactivation_push_radius_km'"
  [ "$GOT" = 45 ] || record "N8 a number saved in the panel stays" "$GOT"

  # N9: a copy with Windows line endings (pasted into the SQL Editor), also over a body that already has them,
  # passes the same checks.
  fresh "${MAIN}_crlf"; sed 's/\r$//; s/$/\r/' "$MIG" > "$OUT/crlf.sql"
  db -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.notify_offline_drivers_for_searching_rides()'::regprocedure), chr(10), chr(13) || chr(10)); END \$x\$" >/dev/null || { echo "could not prepare N9"; exit 2; }
  if apply "$OUT/crlf.sql" && apply "$OUT/crlf.sql"; then
    if run_tests; then
      ask "SELECT count(*) || coalesce(' ' || min(name), '') FROM rehearsal._t_fail"
      [ "$GOT" = 0 ] || record "N9 a CRLF copy passes the same checks" "$GOT"
    else record "N9 tests.sql runs on the CRLF copy"; fi
  else record "N9 a CRLF copy applies" "$(grep -m1 ERROR "$OUT/apply")"; fi
  DB="$MAIN"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"${MAIN}_neg\" WITH (FORCE)" -c "DROP DATABASE IF EXISTS \"${MAIN}_crlf\" WITH (FORCE)" >/dev/null 2>&1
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
