#!/usr/bin/env bash
# Rehearsal of 00828 (the retry key of a gift belongs to its sender). scaffold.sql carries production's
# bodies of send_gift and recharge_driver_quota; tests.sql records what does not hold in
# rehearsal._t_fail; R1 and R2 below send the same gift from two sessions at once (R2: the migration
# lands while the first one is still open).
#   supabase/tests/00828/run.sh none                                            -> must FAIL (exit 1)
#   supabase/tests/00828/run.sh supabase/migrations/00828_gift_key_per_sender.sql -> must PASS, with
#     negative proofs on a fresh database: P1 an unknown body of either function stops the whole
#     migration; P2 a wrong grant, a second signature, another search_path or a lost SECURITY
#     DEFINER stops it; P3 a CRLF copy (pasted from Windows into the SQL Editor) leaves the same bodies.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
NEG="${DB}_neg"
COPIES="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }; trap 'rm -rf "$COPIES"' EXIT
TMP="$COPIES/out"; CRLF="$COPIES/crlf.sql"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
ko() { db -c "INSERT INTO rehearsal._t_fail VALUES ('$1', NULL)" >/dev/null || { echo "could not record: $1"; exit 2; }; }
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

# All she has: the second call has to find the gift before it looks at a balance that is now 0.
ONE="SELECT rehearsal.gift('ana', 'carla', 10000, 'k-race')"
PAID="SELECT rehearsal.balance('ana') || '/' || rehearsal.balance('carla') || '/' || count(*) FROM public.wallet_transfers"
# two_sessions NAME RUNNER [FILE]: a first session makes the gift and holds it open until the second
# one, with the same key, is seen waiting for it; then it commits. FILE is a migration applied in
# between, with the first still open. One gift has to be made and paid, and both have to return it.
two_sessions() {
  local name="$1" run="$2" first second seen
  "$run" -c "SELECT rehearsal.fresh()" >/dev/null || { echo "could not prepare $name"; exit 2; }
  "$run" -c "BEGIN" -c "$ONE" -c "DO \$w\$ BEGIN
      FOR i IN 1..200 LOOP
        PERFORM pg_stat_clear_snapshot();
        IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND application_name = 'second' AND wait_event_type = 'Lock') THEN RETURN; END IF;
        PERFORM pg_sleep(0.05);
      END LOOP;
      RAISE EXCEPTION 'the second session never waited for the first';
    END \$w\$" -c "COMMIT" >"$TMP" 2>&1 &
  first=$!
  for _ in $(seq 1 100); do
    seen=$("$run" -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND query LIKE 'DO %' AND state = 'active'") || { echo "could not see the first session of $name" >&2; exit 2; }
    [ "$seen" = 1 ] && break
    kill -0 "$first" 2>/dev/null || break  # it ended on its own: the wait below says why
    sleep 0.05
  done
  if [ $# -eq 3 ]; then
    local rc=0; "$run" -1 -c "SET SESSION AUTHORIZATION postgres" -f "$3" >/dev/null || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply the CRLF copy (psql exited $rc)" >&2; exit 2; }
    [ "$rc" -eq 0 ] || ko "$name: the migration does not apply with a gift open"
  fi
  second=$(PGAPPNAME=second "$run" -c "$ONE") || { echo "could not run the second session of $name"; exit 2; }
  wait "$first" || { echo "could not run the first session of $name: $(cat "$TMP")"; exit 2; }
  local paid gift
  paid=$("$run" -c "$PAID") && gift=$("$run" -c "SELECT min(id::text) FROM public.wallet_transfers") || { echo "could not read what $name left" >&2; exit 2; }
  [ "$paid" = 0/10000/1 ] || ko "$name: it is paid once"
  [ "$second" = "$gift" ] || ko "$name: the second call returns the gift of the first"
}
two_sessions "R1 two calls at once with the same key" db

if [ "$MIG" != none ]; then
  BODIES="SELECT string_agg(proname || md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ('send_gift', 'recharge_driver_quota')"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
  neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  before=$(neg -c "$BODIES") || { echo "could not read the bodies ($NEG)"; exit 2; }
  # refuses NAME SQL MESSAGE: with SQL run first, in the same transaction, the migration stops for
  # that reason and leaves nothing. Once one of them does not stop it, the database is migrated and
  # the next proofs would prove nothing.
  applied=0
  refuses() {
    [ "$applied" = 0 ] || return 0
    local rc=0 now
    neg -1 -c "$2" -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >"$TMP" 2>&1 || rc=$?
    [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run $1 (psql exited $rc)" >&2; exit 2; }
    if [ "$rc" -eq 0 ]; then
      ko "$1 does not stop the migration"; applied=1
    elif ! grep -q "$3" "$TMP"; then
      ko "$1 stops it for another reason"
    fi
    now=$(neg -c "$BODIES") || { echo "could not read what $1 left" >&2; exit 2; }
    [ "$applied" = 1 ] || [ "$now" = "$before" ] || ko "$1: the refused migration left something behind"
  }
  for fn in send_gift recharge_driver_quota; do
    refuses "P1 an unknown body of $fn" "DO \$d\$ DECLARE d text; BEGIN
        SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE proname = '$fn';
        EXECUTE replace(d, 'BEGIN' || chr(10), 'BEGIN  -- another change' || chr(10));
      END \$d\$" "00828: $fn.* has an unknown body"
  done
  refuses "P2 a client that can call send_gift without a session" \
    "GRANT EXECUTE ON FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) TO anon" "00828 check: wrong grants"
  refuses "P2 an app that can no longer call send_gift" \
    "REVOKE EXECUTE ON FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) FROM authenticated" "00828 check: wrong grants"
  refuses "P2 a second signature of send_gift" \
    "CREATE FUNCTION public.send_gift(uuid) RETURNS uuid LANGUAGE sql AS 'SELECT \$1'" "00828 check: another signature exists"
  refuses "P2 a send_gift that is not SECURITY DEFINER any more" \
    "ALTER FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) SECURITY INVOKER" "00828 check: unexpected function"
  refuses "P2 a server that can no longer call send_gift" \
    "REVOKE EXECUTE ON FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) FROM service_role" "00828 check: wrong grants"
  refuses "P2 a client that can call recharge_driver_quota without a session" \
    "GRANT EXECUTE ON FUNCTION public.recharge_driver_quota(uuid, integer, text) TO anon" "00828 check: wrong grants"
  refuses "P2 a send_gift with another search_path" \
    "ALTER FUNCTION public.send_gift(uuid, uuid, integer, text, public.wallet_account_type, text) SET search_path TO public" "00828 check: unexpected function"
  if [ "$applied" = 0 ]; then
    # P3 and R2 together: the copy with carriage returns is what lands while the first gift is open.
    neg -c "CREATE SCHEMA rehearsal; GRANT USAGE ON SCHEMA rehearsal TO PUBLIC" -f "$DIR/helpers.sql" >/dev/null || { echo "could not prepare R2"; exit 2; }
    sed 's/\r$//; s/$/\r/' "$MIG" > "$CRLF"
    two_sessions "R2 the migration lands while the first call is open" neg "$CRLF"
    got=$(neg -c "$BODIES") && want=$(db -c "$BODIES") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    [ "$got" = "$want" ] || ko "P3 the CRLF copy leaves other bodies"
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
