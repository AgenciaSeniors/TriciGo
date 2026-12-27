#!/usr/bin/env bash
# Rehearsal of migration 00704 (local Postgres 16; no PostGIS needed).
#   supabase/tests/00704/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00704/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests, then
#       a CRLF copy and negative tests of the migration's own guards: must PASS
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

# A fresh database with the scaffold and the failure table.
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
}
# Apply a migration file as postgres, the scaffold's owner, which is not a superuser (as in production).
apply() { db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1"; }
# The failures recorded by tests.sql, without carriage returns. No pipe: a failed read must stop the
# script, never look like "no failures". These run inside $( ), where exit only leaves the subshell,
# so every caller adds `|| exit 2`, and the message goes to stderr: on stdout it would be captured
# and printed as a FAIL line, which CI would take as the expected RED.
read_fails() {
  local out
  out=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
body_md5() {
  local out
  out=$(db -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.$1()'::regprocedure") || { echo "could not read the body of $1" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
# A body the migration does not know: the function returns NEW and nothing else.
stub_body() {
  db -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.$1() RETURNS trigger
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN RETURN NEW; END; \$f\$" >/dev/null \
    || { echo "could not replace $1" >&2; exit 2; }
}

fresh
if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent.
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
fails=$(read_fails) || exit 2

if [ "$MIG" != none ]; then
  want_sms=$(sed -nE "s/.*c_sms_new +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  want_accept=$(sed -nE "s/.*c_accept_new +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  want_complete=$(sed -nE "s/.*c_complete_new +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  [ -n "$want_sms" ] && [ -n "$want_accept" ] && [ -n "$want_complete" ] || { echo "could not read the expected md5s from $MIG"; exit 2; }
  # Removed on every way out: the checks below can stop the script with exit 2.
  tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT

  # N1: a copy with Windows line ends applies, passes the same tests and leaves the same bodies.
  fresh
  sed 's/$/\r/' "$MIG" > "$tmp"
  rc=0; apply "$tmp" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then
    run_tests || fails+=$'\n'"N1 tests.sql raised an error after a CRLF copy"
    crlf_fails=$(read_fails) || exit 2
    [ -n "$crlf_fails" ] && fails+=$'\n'"N1 a CRLF copy passes the tests: ${crlf_fails//$'\n'/; }"
    got=$(body_md5 notify_ride_status_sms) || exit 2
    [ "$got" = "$want_sms" ] || fails+=$'\n'"N1 a CRLF copy leaves notify_ride_status_sms at md5 $want_sms: $got"
    got=$(body_md5 notify_trusted_contacts_on_accept) || exit 2
    [ "$got" = "$want_accept" ] || fails+=$'\n'"N1 a CRLF copy leaves notify_trusted_contacts_on_accept at md5 $want_accept: $got"
    got=$(body_md5 notify_trusted_contacts_on_complete) || exit 2
    [ "$got" = "$want_complete" ] || fails+=$'\n'"N1 a CRLF copy leaves notify_trusted_contacts_on_complete at md5 $want_complete: $got"
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi

  # N2: a notify_ride_status_sms body the migration does not know stops it.
  fresh
  stub_body notify_ride_status_sms || exit 2
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N2 an unknown SMS body stops the migration (it applied)"
  case "$out" in *"notify_ride_status_sms has an unknown body"*) ;; *) fails+=$'\n'"N2 an unknown SMS body stops the migration with its own message";; esac

  # N3: an unknown accept body stops it, and the SMS function it already patched goes back.
  fresh
  stub_body notify_trusted_contacts_on_accept || exit 2
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N3 an unknown accept body stops the migration (it applied)"
  case "$out" in *"notify_trusted_contacts_on_accept has an unknown body"*) ;; *) fails+=$'\n'"N3 an unknown accept body stops the migration with its own message";; esac
  got=$(body_md5 notify_ride_status_sms) || exit 2
  [ "$got" != "$want_sms" ] || fails+=$'\n'"N3 a stopped migration leaves notify_ride_status_sms as it was"

  # N4: an unknown completion body stops it, and the grant it revokes stays.
  fresh
  stub_body notify_trusted_contacts_on_complete || exit 2
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N4 an unknown completion body stops the migration (it applied)"
  case "$out" in *"notify_trusted_contacts_on_complete has an unknown body"*) ;; *) fails+=$'\n'"N4 an unknown completion body stops the migration with its own message";; esac
  got=$(db -c "SELECT has_function_privilege('authenticated', 'public.notify_trusted_contacts_on_complete()', 'EXECUTE')") || exit 2
  [ "${got//$'\r'/}" = t ] || fails+=$'\n'"N4 a stopped migration leaves the completion grant as it was"

  # N5: a client that can still execute one of the functions (through a role it belongs to) stops it.
  fresh
  db -c "DO \$r\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rehearsal_00704_grantee') THEN
           CREATE ROLE rehearsal_00704_grantee NOLOGIN; END IF; END \$r\$;
         GRANT rehearsal_00704_grantee TO authenticated;
         GRANT EXECUTE ON FUNCTION public.notify_ride_status_sms() TO rehearsal_00704_grantee" >/dev/null || { echo "could not set up N5"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N5 a client allowed to execute an SMS function stops the migration (it applied)"
  case "$out" in *"a client can execute"*) ;; *) fails+=$'\n'"N5 a client allowed to execute an SMS function stops the migration with its own message";; esac
  db -c "REVOKE rehearsal_00704_grantee FROM authenticated" >/dev/null 2>&1
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP ROLE IF EXISTS rehearsal_00704_grantee" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do [ -n "$line" ] && echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
