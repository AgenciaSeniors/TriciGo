#!/usr/bin/env bash
# Rehearsal of 00816 (a service type turned off keeps the rides already requested). scaffold.sql builds
# what requests, accepts, assigns, prices the stops of and charges a ride, with production's bodies
# (live-bodies.sql); tests.sql turns the service off in the middle and records what does not hold in
# rehearsal._t_fail.
#   supabase/tests/00816/run.sh none                                                              -> must FAIL (exit 1)
#   supabase/tests/00816/run.sh supabase/migrations/00816_service_off_keeps_requested_rides.sql   -> must PASS, with
#     negative proofs on a fresh database: N1 an unknown body of any of the five functions stops the whole
#     migration; N2 a CRLF copy (pasted from Windows into the SQL Editor) leaves the same bodies; N3 a
#     wrong grant, a missing foreign key or a lost SECURITY DEFINER stops it.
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
if [ "$MIG" != none ]; then
  NEG="${DB}_neg"; TMP="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$TMP"' EXIT
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  ko() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null || { echo "could not record: $1"; exit 2; }; }
  BODIES="SELECT string_agg(proname || md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ('complete_ride_and_pay',
          'accept_ride_v2', 'admin_assign_ride_to_driver', '_waypoint_pricing', '_write_ride_estimate_snapshot', 'tg_rides_service_type_active')"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
  neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  # N1: each function in turn has a body nobody reviewed (one comment more), and is put back after.
  before=$(neg -c "$BODIES") || { echo "could not read the bodies ($NEG)"; exit 2; }
  applied=0
  for fn in complete_ride_and_pay accept_ride_v2 admin_assign_ride_to_driver _waypoint_pricing _write_ride_estimate_snapshot; do
    neg -c "DO \$d\$ DECLARE d text; BEGIN
              SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE proname = '$fn';
              EXECUTE replace(d, 'BEGIN' || chr(10), 'BEGIN  -- another change' || chr(10));
            END \$d\$" >/dev/null || { echo "could not change $fn ($NEG)"; exit 2; }
    changed=$(neg -c "$BODIES") || exit 2
    [ "$changed" != "$before" ] || ko "N1 $fn was not changed by the test"
    if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1; then
      # It is applied now: nothing after this can be proved on this database.
      ko "N1 an unknown body of $fn does not stop the migration"; applied=1; break
    fi
    [ "$(neg -c "$BODIES")" = "$changed" ] || ko "N1 the refused migration left something behind ($fn)"
    neg -c "DO \$d\$ DECLARE d text; BEGIN
              SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE proname = '$fn';
              EXECUTE replace(d, 'BEGIN  -- another change' || chr(10), 'BEGIN' || chr(10));
            END \$d\$" >/dev/null || { echo "could not restore $fn ($NEG)"; exit 2; }
  done
  if [ "$applied" = 0 ]; then
    [ "$(neg -c "$BODIES")" = "$before" ] || { echo "the bodies were not restored ($NEG)"; exit 2; }
    # N3: each condition the migration checks at the end, broken by a statement of the same transaction.
    refuses() {
      local rc=0
      neg -1 -c "$2" -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >"$TMP" 2>&1 || rc=$?
      [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run N3 $1 (psql exited $rc)" >&2; exit 2; }
      if [ "$rc" -eq 0 ]; then
        ko "N3 $1 does not stop the migration"; applied=1
      elif ! grep -q "$3" "$TMP"; then
        ko "N3 $1 stops it for another reason"
      fi
    }
    refuses "a client that can execute accept_ride_v2 without a session" \
      "GRANT EXECUTE ON FUNCTION public.accept_ride_v2(uuid, uuid) TO anon" "00816 check: wrong grants"
    [ "$applied" = 1 ] || refuses "a rides.service_type with no foreign key" \
      "ALTER TABLE public.rides DROP CONSTRAINT rides_service_type_fkey" "00816 check: rides.service_type no longer references"
    [ "$applied" = 1 ] || refuses "a function that is not SECURITY DEFINER any more" \
      "ALTER FUNCTION public.complete_ride_and_pay(uuid, uuid, integer, integer) SECURITY INVOKER" "00816 check: unexpected function body"
  fi
  if [ "$applied" = 0 ]; then
    # N2
    sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP"
    rc=0; neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP" >/dev/null || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
    [ "$rc" -eq 0 ] || ko "N2 the CRLF copy does not apply"
    got=$(neg -c "$BODIES") && want=$(db -c "$BODIES") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    [ "$got" = "$want" ] || ko "N2 the CRLF copy leaves other bodies"
  fi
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
