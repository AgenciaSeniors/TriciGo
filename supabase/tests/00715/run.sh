#!/usr/bin/env bash
# Rehearsal of migration 00715 (local Postgres 16 or 17; no PostGIS needed).
#   supabase/tests/00715/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00715/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests, then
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
sos_md5() {
  local out
  out=$(db -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.notify_trusted_contacts_on_sos()'::regprocedure") || { echo "could not read the SOS body" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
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
  want_old=$(sed -nE "s/.*c_sos_old +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  want_new=$(sed -nE "s/.*c_sos_new +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
  [ -n "$want_old" ] && [ -n "$want_new" ] || { echo "could not read the expected md5s from $MIG"; exit 2; }
  got=$(sos_md5) || exit 2
  [ "$got" = "$want_new" ] || fails+=$'\n'"P1 the migration leaves notify_trusted_contacts_on_sos at md5 $want_new: $got"
  # Removed on every way out: the checks below can stop the script with exit 2.
  tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT

  # N1: a copy with Windows line ends applies, passes the same tests and leaves the same body.
  fresh
  sed 's/$/\r/' "$MIG" > "$tmp"
  rc=0; apply "$tmp" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then
    run_tests || fails+=$'\n'"N1 tests.sql raised an error after a CRLF copy"
    crlf_fails=$(read_fails) || exit 2
    [ -n "$crlf_fails" ] && fails+=$'\n'"N1 a CRLF copy passes the tests: ${crlf_fails//$'\n'/; }"
    got=$(sos_md5) || exit 2
    [ "$got" = "$want_new" ] || fails+=$'\n'"N1 a CRLF copy leaves notify_trusted_contacts_on_sos at md5 $want_new: $got"
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi

  # N2: an SOS body the migration does not know stops it, and the function stays as it was.
  fresh
  db -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.notify_trusted_contacts_on_sos() RETURNS trigger
         LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN RETURN NEW; END; \$f\$" >/dev/null \
    || { echo "could not set up N2"; exit 2; }
  stub=$(sos_md5) || exit 2
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N2 an unknown SOS body stops the migration (it applied)"
  case "$out" in *"notify_trusted_contacts_on_sos has an unknown body"*) ;; *) fails+=$'\n'"N2 an unknown SOS body stops the migration with its own message";; esac
  got=$(sos_md5) || exit 2
  [ "$got" = "$stub" ] || fails+=$'\n'"N2 a stopped migration leaves the SOS function as it was"

  # N3: a missing name helper stops it, and the SOS function stays at the production body.
  fresh
  db -c "DROP FUNCTION public._third_party_person_name(text)" >/dev/null || { echo "could not set up N3"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N3 a missing name helper stops the migration (it applied)"
  case "$out" in *"_third_party_person_name(text) is missing or has an unknown body"*) ;; *) fails+=$'\n'"N3 a missing name helper stops the migration with its own message";; esac
  got=$(sos_md5) || exit 2
  [ "$got" = "$want_old" ] || fails+=$'\n'"N3 a stopped migration leaves the SOS function at the production body"

  # N4: a name helper with another body stops it.
  fresh
  db -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public._third_party_person_name(p_name text) RETURNS text
         LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog', 'public' AS \$f\$ SELECT p_name \$f\$" >/dev/null \
    || { echo "could not set up N4"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N4 a name helper with another body stops the migration (it applied)"
  case "$out" in *"_third_party_person_name(text) is missing or has an unknown body"*) ;; *) fails+=$'\n'"N4 a name helper with another body stops the migration with its own message";; esac

  # N5: an owner of the SOS function that cannot run the helper stops it (the patched function would
  # fail on every SOS, and its handler would hide that).
  fresh
  db -c "DO \$r\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rehearsal_00715_owner') THEN
           CREATE ROLE rehearsal_00715_owner NOLOGIN; END IF; END \$r\$;
         ALTER FUNCTION public._third_party_person_name(text) OWNER TO rehearsal_00715_owner;
         REVOKE ALL ON FUNCTION public._third_party_person_name(text) FROM PUBLIC" >/dev/null || { echo "could not set up N5"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N5 an owner that cannot run the helper stops the migration (it applied)"
  case "$out" in *"cannot execute public._third_party_person_name(text)"*) ;; *) fails+=$'\n'"N5 an owner that cannot run the helper stops the migration with its own message";; esac
  got=$(sos_md5) || exit 2
  [ "$got" = "$want_old" ] || fails+=$'\n'"N5 a stopped migration leaves the SOS function at the production body"

  # N6: a client that can execute the SOS function (through a role it belongs to) stops it.
  fresh
  db -c "DO \$r\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rehearsal_00715_grantee') THEN
           CREATE ROLE rehearsal_00715_grantee NOLOGIN; END IF; END \$r\$;
         GRANT rehearsal_00715_grantee TO authenticated;
         GRANT EXECUTE ON FUNCTION public.notify_trusted_contacts_on_sos() TO rehearsal_00715_grantee" >/dev/null || { echo "could not set up N6"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N6 a client allowed to execute the SOS function stops the migration (it applied)"
  case "$out" in *"a client can execute notify_trusted_contacts_on_sos()"*) ;; *) fails+=$'\n'"N6 a client allowed to execute the SOS function stops the migration with its own message";; esac
  db -c "REVOKE rehearsal_00715_grantee FROM authenticated" >/dev/null 2>&1
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP ROLE IF EXISTS rehearsal_00715_grantee" >/dev/null 2>&1
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP ROLE IF EXISTS rehearsal_00715_owner" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do [ -n "$line" ] && echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
