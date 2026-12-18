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
# 00734 only, after GREEN, each on a fresh database:
#   N1 the migration refuses to run without _third_party_person_name (00635), even with
#      check_function_bodies off;
#   N2 a CRLF copy (pasted from Windows into the SQL Editor) applies and passes every check above;
#   N3 its own check stops a copy without the REVOKE (anon keeps EXECUTE by default privileges);
#   N4 its own check stops a copy that also returns the driver's phone;
#   N5 its own check stops a copy that is not SECURITY DEFINER.
if [ "$MIG" != none ]; then
  NEG="${DB}_neg"
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  mutant() { # $1 name, $2 file: the mutated copy must differ from the migration and must not apply.
    if cmp -s "$MIG" "$2"; then
      db -c "INSERT INTO rehearsal._t_fail VALUES ('$1: the mutated copy could not be made', NULL)" >/dev/null
    else
      fresh
      if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$2" >/dev/null 2>&1; then
        db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null
      fi
    fi
    rm -f "$2"
  }

  fresh
  neg -c "DROP FUNCTION public._third_party_person_name(text)" >/dev/null || { echo "could not drop the helper ($NEG)"; exit 2; }
  # check_function_bodies off (as a restore or a dump replay runs): only the guard can stop it then.
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -c "SET check_function_bodies = off" -f "$MIG" >/dev/null 2>&1; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N1 the migration refuses to run without _third_party_person_name', NULL)" >/dev/null
  fi

  fresh
  # Removed on every way out: the checks below can stop the script with exit 2.
  CRLF="$(mktemp)"; trap 'rm -f "$CRLF"' EXIT
  sed 's/$/\r/' "$MIG" > "$CRLF"
  if ! grep -qU $'\r' "$CRLF"; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 the CRLF copy could not be made', NULL)" >/dev/null
  elif ! neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$CRLF" >/dev/null 2>&1; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 a CRLF copy applies', NULL)" >/dev/null
  else
    neg -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
            GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail ($NEG)"; exit 2; }
    DB="$NEG" run_tests || db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 tests.sql runs on the CRLF copy', NULL)" >/dev/null
    crlf_fails=$(neg -c "SELECT count(*) FROM rehearsal._t_fail") || { echo "could not read $NEG"; exit 2; }
    [ "${crlf_fails//$'\r'/}" = 0 ] || db -c "INSERT INTO rehearsal._t_fail VALUES ('N2 the CRLF copy passes every check', '$crlf_fails failures')" >/dev/null
  fi
  rm -f "$CRLF"

  NOREVOKE="$(mktemp)"
  grep -v '^REVOKE ALL ON FUNCTION public.get_finished_ride_driver' "$MIG" > "$NOREVOKE"
  mutant 'N3 the migration stops a copy left executable by anon' "$NOREVOKE"

  PHONE="$(mktemp)"
  sed -e 's/^RETURNS TABLE (driver_user_id uuid, driver_display_name text)$/RETURNS TABLE (driver_user_id uuid, driver_display_name text, driver_phone text)/' \
      -e 's/^         public._third_party_person_name(u.full_name)$/         public._third_party_person_name(u.full_name), u.phone/' "$MIG" > "$PHONE"
  if [ "$(grep -c 'u.phone\|driver_phone text' "$PHONE")" != 2 ]; then
    db -c "INSERT INTO rehearsal._t_fail VALUES ('N4 the phone copy changes both lines', NULL)" >/dev/null
  fi
  mutant 'N4 the migration stops a copy that returns the phone' "$PHONE"

  INVOKER="$(mktemp)"
  grep -v '^SECURITY DEFINER$' "$MIG" > "$INVOKER"
  mutant 'N5 the migration stops a copy that is not SECURITY DEFINER' "$INVOKER"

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
