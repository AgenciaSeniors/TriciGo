#!/usr/bin/env bash
# Rehearsal of migration 00743 (local Postgres 16 or 17; no PostGIS needed).
#   supabase/tests/00743/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00743/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests, a ride
#       that meets a locked counter, a CRLF copy and negative tests of the migration's own guards: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
PATCHED="handle_new_user notify_trusted_contacts_on_accept notify_trusted_contacts_on_complete notify_ride_status_sms"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# Run tests.sql, as the template does. psql exits 3 when a statement of it raised an error
# (ON_ERROR_STOP): that is a result, and run_tests returns 3. Any other failure (2: the connection
# was lost; 1: psql could not run the file) means the rehearsal could not run, so it stops the
# script with exit 2 and the message on stderr: exit 1 with a FAIL line is what CI takes as the
# expected RED. Call it directly, never inside $( ), where exit only leaves the subshell.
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
# One value, without carriage returns. It runs inside $( ), where exit only leaves the subshell, so
# every caller adds `|| exit 2`, and the message goes to stderr: on stdout CI would read it as a FAIL.
read_db() {
  local out
  out=$(db -c "$1") || { echo "could not read: $1" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
read_fails() { read_db "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1"; }
body_md5() { read_db "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.$1()'::regprocedure"; }
# The migration must stop with its own message, and leave the three functions as they were.
must_stop() {
  local name="$1" want="$2" before after out
  before=$(for f in $PATCHED; do body_md5 "$f"; done) || exit 2
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"$name (it applied)"
  case "$out" in *"$want"*) ;; *) fails+=$'\n'"$name, with its own message: $out";; esac
  after=$(for f in $PATCHED; do body_md5 "$f"; done) || exit 2
  [ "$before" = "$after" ] || fails+=$'\n'"$name, and leaves the functions as they were"
}

fresh
if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent.
  for pass in 1 2; do
    apply "$MIG" >/dev/null 2>&1 || { apply "$MIG"; echo "FAIL migration (pass $pass)"; exit 1; }
  done
  bodies=$(for f in $PATCHED; do body_md5 "$f"; done) || exit 2
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
fails=$(read_fails) || exit 2

if [ "$MIG" != none ]; then
  # L: another ride holds the counter for 5 s. This one is accepted without waiting for it.
  fresh; apply "$MIG" >/dev/null 2>&1 || { echo "FAIL migration (L)"; exit 1; }
  ride=$(read_db "INSERT INTO public.trusted_contacts (user_id, name, phone) VALUES ('00000000-0000-0000-0000-0000000000b4', 'Ana', '+34612345678');
                  INSERT INTO public.rides (customer_id) VALUES ('00000000-0000-0000-0000-0000000000b4') RETURNING id") || exit 2
  db -c "BEGIN; SELECT public.check_rate_limit('trusted-contact-sms:abroad', 20, 86400); SELECT pg_advisory_lock(743); SELECT pg_sleep(5); COMMIT;" >/dev/null &
  holder=$!
  for _ in $(seq 1 50); do
    held=$(read_db "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 743 AND granted") || exit 2
    [ "$held" = 1 ] && break; sleep 0.1
  done
  [ "$held" = 1 ] || { echo "could not hold the counter"; exit 2; }
  took=$(read_db "DO \$l\$ DECLARE t timestamptz := clock_timestamp(); BEGIN
                    UPDATE public.rides SET status = 'accepted' WHERE id = '$ride';
                    CREATE TABLE rehearsal._took AS SELECT extract(epoch FROM clock_timestamp() - t) AS s; END \$l\$;
                  SELECT s < 2 FROM rehearsal._took") || exit 2
  [ "$took" = t ] || fails+=$'\n'"L1 a ride does not wait for a counter that another one holds"
  got=$(read_db "SELECT (SELECT status FROM public.rides WHERE id = '$ride') || ' ' || (SELECT count(*) FROM net._calls WHERE body->>'event_type' = 'trusted_contact_share') || ' ' ||
                        (SELECT metadata::text FROM public.rpc_attempt_log WHERE target_id = '$ride')") || exit 2
  [ "$got" = 'accepted 0 {"event": "trusted_contact_share", "reason": "limiter_error", "sqlstate": "55P03"}' ] \
    || fails+=$'\n'"L2 it is accepted, its SMS abroad is held back and leaves its trace: $got"
  wait "$holder"

  # N1: a copy with Windows line ends applies, passes the same tests and leaves the same bodies.
  fresh
  # Removed on every way out: the checks below can stop the script with exit 2.
  tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT; sed 's/$/\r/' "$MIG" > "$tmp"
  rc=0; apply "$tmp" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then
    got=$(for f in $PATCHED; do body_md5 "$f"; done) || exit 2
    [ "$got" = "$bodies" ] || fails+=$'\n'"N1 a CRLF copy leaves the same bodies"
    run_tests || fails+=$'\n'"N1 tests.sql raised an error after a CRLF copy"
    got=$(read_fails) || exit 2
    [ -z "$got" ] || fails+=$'\n'"N1 a CRLF copy passes the tests: ${got//$'\n'/; }"
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi
  rm -f "$tmp"

  # N2: a body the migration does not know stops it.
  for f in $PATCHED; do
    fresh
    db -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.$f() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
           SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN RETURN NEW; END; \$f\$" >/dev/null || { echo "could not replace $f"; exit 2; }
    must_stop "N2 an unknown body of $f stops the migration" "$f has an unknown body"
  done

  # N3: an SOS that asks for the cap stops it.
  fresh
  db -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.notify_trusted_contacts_on_sos() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
         SET search_path TO 'public', 'pg_catalog' AS \$f\$ BEGIN PERFORM public._sms_abroad_allowed('trusted_contact', '', NULL, NULL, 'sos'); RETURN NEW; END; \$f\$" >/dev/null \
    || { echo "could not replace the SOS function"; exit 2; }
  must_stop "N3 an SOS that uses the cap stops the migration" "these use it too: notify_trusted_contacts_on_sos"

  # N4: a client that could execute the check (through a role it belongs to) stops it.
  fresh
  db -c "DO \$r\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rehearsal_00743_grantee') THEN
           CREATE ROLE rehearsal_00743_grantee NOLOGIN; END IF; END \$r\$;
         GRANT rehearsal_00743_grantee TO authenticated;
         ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO rehearsal_00743_grantee" >/dev/null || { echo "could not set up N4"; exit 2; }
  must_stop "N4 a client allowed to execute the check stops the migration" "a client can execute"
  db -c "REVOKE rehearsal_00743_grantee FROM authenticated" >/dev/null 2>&1
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP ROLE IF EXISTS rehearsal_00743_grantee" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<<"$fails"
  exit 1
fi
echo "PASS"
