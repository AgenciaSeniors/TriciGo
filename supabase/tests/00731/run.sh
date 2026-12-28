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
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi

if [ "$MIG" != none ]; then
  # Negative checks of the migration's own checks, and a copy pasted from Windows (CRLF).
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
    db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
    db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
           GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
  }
  # A refusal is an error the server raised (psql exits 3). Any other failure (2, the connection was
  # lost; 1, psql could not run the file) means the check could not run: exit 2, never a FAIL line.
  apply() {
    local rc=0
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>&1 || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $1 (psql exited $rc)" >&2; exit 2; }
    return "$rc"
  }
  neg=0
  # N1: a BEFORE UPDATE trigger that sorts after zz_rides_version: the migration refuses.
  fresh
  db -c "SET ROLE postgres; CREATE TRIGGER zzz_late BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_scaffold_touch();" >/dev/null || { echo "could not set up N1" >&2; exit 2; }
  if apply "$MIG"; then echo "FAIL N1 the migration refuses a BEFORE UPDATE trigger after zz_rides_version"; neg=1; fi
  # N2: the copy with CRLF line ends applies and passes the checks.
  fresh
  # Removed on every way out, also when the run is interrupted before the rm below.
  copies="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$copies"' EXIT
  crlf="$copies/crlf.sql"; sed 's/$/\r/' "$MIG" > "$crlf"
  if ! apply "$crlf"; then echo "FAIL N2 the CRLF copy applies"; neg=1; fi
  if [ "$neg" = 0 ]; then
    run_tests || { echo "FAIL N2 tests.sql raised an error"; exit 1; }
    # A failed read must stop the script, never look like "no failures".
    fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
    [ -n "${fails//$'\r'/}" ] && { echo "FAIL N2 the CRLF copy passes the checks: $fails"; neg=1; }
  fi
  # N3: V6 sees the order of the triggers: a copy of the version trigger that runs before the
  # 00634 guard makes the customer's share_token update fail, and V6 reports it.
  fresh
  apply "$MIG" || { echo "FAIL N3 the migration applies"; neg=1; }
  db -c "CREATE TRIGGER a_version_first BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_version();" >/dev/null || { echo "could not set up N3" >&2; exit 2; }
  run_tests || { echo "FAIL N3 tests.sql raised an error"; exit 1; }
  fails=$(db -c "SELECT name FROM rehearsal._t_fail") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  case "$fails" in
    *"V6 "*) ;;
    *) echo "FAIL N3 V6 reports a version trigger that runs before the guard"; neg=1 ;;
  esac
  # N4 to N6: what the migration stands on. Each refusal leaves nothing behind.
  refuses() {  # <name> <setup sql> <text of the refusal> [migration file]
    fresh
    if [ -n "$2" ]; then db -c "SET ROLE postgres; $2" >/dev/null || { echo "could not set up $1"; exit 2; }; fi
    rc=0; out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "${4:-$MIG}" 2>&1 >/dev/null) || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the migration for $1 (psql exited $rc)" >&2; exit 2; }
    case "$out" in *"$3"*) ;; *) echo "FAIL $1: ${out:-it applied}"; neg=1 ;; esac
    left=$(db -c "SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.rides'::regclass AND attname = 'version'") || { echo "could not read what $1 left" >&2; exit 2; }
    [ "${left//$'\r'/}" = 0 ] || { echo "FAIL $1: the refused migration left rides.version"; neg=1; }
  }
  refuses "N4 refuses before 00713" "ALTER TABLE public.rides DROP COLUMN vehicle_id" "apply 00713 first"
  refuses "N5 refuses when an inner function has another signature" \
    "DROP FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer)" "complete_ride_and_pay(uuid, uuid, integer, integer) does not exist"
  # With production's default privileges, a copy that does not revoke the sequence is refused.
  open="$copies/open.sql"; grep -v '^REVOKE ALL ON SEQUENCE' "$MIG" > "$open"
  refuses "N6 refuses to leave the sequence to the clients" "" "clients must not use rides_version_seq" "$open"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
  [ "$neg" = 0 ] || exit 1
fi
echo "PASS"
