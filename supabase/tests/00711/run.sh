#!/usr/bin/env bash
# Rehearsal of migration 00711 (reject_ride_offer, TG-41). Needs PostGIS: dispatch_ride is the live body.
#   supabase/tests/00711/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00711/run.sh supabase/migrations/<file>   -> scaffold + migration twice + two races +
#       tests, then a CRLF copy and negative tests of the migration's own checks: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
# Named after the database, so two runs from different folders do not share it.
GRANTEE="${DB}_grantee"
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
# script, never look like "no failures". Callers add `|| exit 2`; the message goes to stderr, where it
# cannot be taken for a FAIL line.
read_fails() {
  local out
  out=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}
body_md5() {
  local out
  out=$(db -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.reject_ride_offer(uuid,timestamptz)'::regprocedure") || { echo "could not read the body" >&2; exit 2; }
  printf '%s' "${out//$'\r'/}"
}

D1=00000000-0000-0000-0000-00000000dd01
D2=00000000-0000-0000-0000-00000000dd02
U1=00000000-0000-0000-0000-0000000000d1
U2=00000000-0000-0000-0000-0000000000d2
RA=40000000-0000-0000-0000-0000000000a1
RB=40000000-0000-0000-0000-0000000000b1
RX=40000000-0000-0000-0000-0000000000c1
RY=40000000-0000-0000-0000-0000000000c2
# Two sessions at once. tests.sql reads what they left (R1, R2). A holder takes the ride lock and keeps
# it until the refusals are blocked on it, so the order does not depend on timing.
# Each session of a race ends with 0, or with 3 when the server raised an error: the checks of tests.sql say if that is
# right. Any other end is a lost connection, and the race did not happen.
joined() {
  local pid rc
  for pid in "$@"; do
    rc=0; wait "$pid" || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run a race (psql exited $rc)" >&2; exit 2; }
  done
}
races() {
  # R1: D2's accept holds the ride (as accept_ride_v2 does) while D1 refuses. The refusal must wait for
  # the lock and then see its offer superseded.
  db -c "SELECT stub.set_candidates(ARRAY['D1', 'D2']); SELECT stub.new_ride('$RA', 20);" >/dev/null || { echo "could not set up R1"; exit 2; }
  PGAPPNAME=race_holder db -c "BEGIN;
    SELECT 1 FROM public.rides WHERE id = '$RA' FOR UPDATE;
    SELECT stub.wait_for('race_rej%', 1, true);
    UPDATE public.ride_offers SET status = 'accepted', responded_at = now() WHERE ride_id = '$RA' AND driver_profile_id = '$D2';
    UPDATE public.ride_offers SET status = 'superseded', responded_at = now() WHERE ride_id = '$RA' AND driver_profile_id = '$D1';
    UPDATE public.rides SET status = 'accepted', driver_id = '$D2' WHERE id = '$RA';
    COMMIT;" >/dev/null 2>&1 &
  local holder=$!
  PGAPPNAME=race_rej1 db -c "SELECT stub.wait_for('race_holder', 1, false); SELECT stub.reject_as('$U1', '$RA');" >/dev/null 2>&1 &
  local rej=$!
  joined "$holder" "$rej"

  # R2: D1 and D2 refuse the last two open offers of a ride past stage 1 at the same time, with D3 in
  # range: exactly one of them runs the round.
  db -c "SELECT stub.set_candidates(ARRAY['D1', 'D2']); SELECT stub.new_ride('$RB', 90);
         SELECT stub.set_candidates(ARRAY['D1', 'D2', 'D3']);" >/dev/null || { echo "could not set up R2"; exit 2; }
  PGAPPNAME=race_holder db -c "BEGIN;
    SELECT 1 FROM public.rides WHERE id = '$RB' FOR UPDATE;
    SELECT stub.wait_for('race_rej%', 2, true);
    COMMIT;" >/dev/null 2>&1 &
  holder=$!
  PGAPPNAME=race_rej1 db -c "SELECT stub.wait_for('race_holder', 1, false); SELECT stub.reject_as('$U1', '$RB');" >/dev/null 2>&1 &
  local rej1=$!
  PGAPPNAME=race_rej2 db -c "SELECT stub.wait_for('race_holder', 1, false); SELECT stub.reject_as('$U2', '$RB');" >/dev/null 2>&1 &
  local rej2=$!
  joined "$holder" "$rej1" "$rej2"

  # R3: D1 refuses ride X (its round offers X to D2) while D2 accepts ride Y, where D1 also had an
  # offer. The KPI triggers of ride_offers (00412) lock driver_profiles rows: the accept holds D2's and
  # needs D1's, the round holds D1's and needs D2's. The accept starts waiting first, so without the
  # round's lock_timeout the deadlock detector would abort the accept.
  db -c "SELECT stub.set_candidates(ARRAY['D1']); SELECT stub.new_ride('$RX', 90);
         SELECT stub.set_candidates(ARRAY['D1', 'D2']); SELECT stub.new_ride('$RY', 20, '00000000-0000-0000-0000-0000000000a2');" >/dev/null || { echo "could not set up R3"; exit 2; }
  # The accept, as accept_ride_v2 writes it: ride lock, its offer accepted, then the others superseded.
  PGAPPNAME=race_acc db -c "BEGIN;
    SELECT 1 FROM public.rides WHERE id = '$RY' FOR UPDATE;
    UPDATE public.ride_offers SET status = 'accepted', responded_at = now() WHERE ride_id = '$RY' AND driver_profile_id = '$D2';
    SELECT stub.wait_for('race_rej3_go', 1, false);
    UPDATE public.ride_offers SET status = 'superseded', responded_at = now() WHERE ride_id = '$RY' AND driver_profile_id <> '$D2' AND status = 'pending';
    UPDATE public.rides SET status = 'accepted', driver_id = '$D2' WHERE id = '$RY';
    COMMIT;" >/dev/null 2>&1 &
  holder=$!
  # The refusal waits until the accept holds D2's row, then pauses inside find_best_drivers (after its
  # own offer took D1's row) until the accept is blocked on D1's row.
  PGAPPNAME=race_rej3 db -c "SELECT stub.wait_for('race_acc', 1, false);
    SELECT set_config('application_name', 'race_rej3_go', false);
    SELECT set_config('rehearsal.fbd_wait_for', 'race_acc', false);
    SELECT stub.set_candidates(ARRAY['D1', 'D2']);
    SELECT stub.reject_as('$U1', '$RX');" >/dev/null 2>&1 &
  rej=$!
  joined "$holder" "$rej"
}

fresh
if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent.
  for pass in 1 2; do
    apply "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
  races
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
fails=$(read_fails) || exit 2

if [ "$MIG" != none ]; then
  want=$(body_md5) || exit 2
  # Removed on every way out: the checks below can stop the script with exit 2.
  tmp="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$tmp"' EXIT

  # N1: a copy with Windows line ends applies, passes the same tests and leaves the same body.
  fresh
  sed 's/$/\r/' "$MIG" > "$tmp"
  rc=0; apply "$tmp" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
  if [ "$rc" -eq 0 ]; then
    races
    run_tests || fails+=$'\n'"N1 tests.sql raised an error after a CRLF copy"
    crlf_fails=$(read_fails) || exit 2
    [ -n "$crlf_fails" ] && fails+=$'\n'"N1 a CRLF copy passes the tests: ${crlf_fails//$'\n'/; }"
    got=$(body_md5) || exit 2
    [ "$got" = "$want" ] || fails+=$'\n'"N1 a CRLF copy leaves the body of the LF one ($want): $got"
  else
    fails+=$'\n'"N1 a CRLF copy applies"
  fi

  # N2: a dispatch_ride that re-arms rejected offers too stops the migration.
  fresh
  db -c "SET ROLE postgres; DO \$p\$ DECLARE v text; BEGIN
           v := pg_get_functiondef('public.dispatch_ride(uuid,integer)'::regprocedure);
           EXECUTE replace(v, 'WHERE ride_offers.status = ''expired''', 'WHERE ride_offers.status IN (''expired'', ''rejected'')');
         END \$p\$;" >/dev/null || { echo "could not set up N2"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N2 a dispatch_ride that re-arms rejected offers stops the migration (it applied)"
  case "$out" in *"no longer re-arms only expired offers"*) ;; *) fails+=$'\n'"N2 it stops it with its own message";; esac

  # N6: one that re-arms rejected offers in an OR next to the expired clause stops it too.
  fresh
  db -c "SET ROLE postgres; DO \$p\$ DECLARE v text; BEGIN
           v := pg_get_functiondef('public.dispatch_ride(uuid,integer)'::regprocedure);
           EXECUTE replace(v, 'WHERE ride_offers.status = ''expired''', 'WHERE (ride_offers.status = ''expired'' OR ride_offers.status = ''rejected'')');
         END \$p\$;" >/dev/null || { echo "could not set up N6"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N6 a dispatch_ride with an OR for rejected offers stops the migration (it applied)"
  case "$out" in *"no longer re-arms only expired offers"*) ;; *) fails+=$'\n'"N6 it stops it with its own message";; esac

  # N3: a client that can execute dispatch_ride stops it.
  fresh
  db -c "GRANT EXECUTE ON FUNCTION public.dispatch_ride(uuid, integer) TO authenticated" >/dev/null || { echo "could not set up N3"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N3 a client allowed to run dispatch_ride stops the migration (it applied)"
  case "$out" in *"a client can execute dispatch_ride"*) ;; *) fails+=$'\n'"N3 it stops it with its own message";; esac

  # N4: an owner that cannot run dispatch_ride (so the round could never start) stops it.
  fresh
  db -c "DO \$r\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$GRANTEE') THEN
           CREATE ROLE $GRANTEE NOLOGIN; END IF; END \$r\$;
         ALTER FUNCTION public.dispatch_ride(uuid, integer) OWNER TO $GRANTEE;
         REVOKE EXECUTE ON FUNCTION public.dispatch_ride(uuid, integer) FROM PUBLIC, service_role;" >/dev/null || { echo "could not set up N4"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N4 an owner that cannot run dispatch_ride stops the migration (it applied)"
  case "$out" in *"cannot execute dispatch_ride"*) ;; *) fails+=$'\n'"N4 it stops it with its own message";; esac

  # N5: anon able to execute the new function through a role it belongs to stops it.
  fresh
  db -c "DO \$r\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$GRANTEE') THEN
           CREATE ROLE $GRANTEE NOLOGIN; END IF; END \$r\$;
         GRANT $GRANTEE TO anon;
         ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO $GRANTEE;" >/dev/null || { echo "could not set up N5"; exit 2; }
  out=$(apply "$MIG" 2>&1) && fails+=$'\n'"N5 anon able to execute reject_ride_offer stops the migration (it applied)"
  case "$out" in *"anon can execute reject_ride_offer"*) ;; *) fails+=$'\n'"N5 it stops it with its own message";; esac
  db -c "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM $GRANTEE;
         REVOKE $GRANTEE FROM anon" >/dev/null 2>&1
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP ROLE IF EXISTS $GRANTEE" >/dev/null 2>&1
fails="${fails#$'\n'}"
if [ -n "$fails" ]; then
  while IFS= read -r line; do [ -n "$line" ] && echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
