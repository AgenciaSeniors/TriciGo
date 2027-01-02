#!/usr/bin/env bash
# Rehearsal of 00740 (scheduled rides look for a driver 20 minutes early). The base is the 00739
# rehearsal's, with 00739 applied, plus production's wait functions (live-bodies.sql) and the no-show
# check of 00726, copied out of that migration.
#   supabase/tests/00740/run.sh none                         -> must FAIL (exit 1)
#   supabase/tests/00740/run.sh supabase/migrations/<file>   -> migration twice + tests, a CRLF copy on a
#                                                              fresh database, unknown bodies and missing
#                                                              migrations refused: must PASS
# Exit 0 pass, 1 a check or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00740
BASE="$DIR/../00683"
B739="$DIR/../00739"
M="$ROOT/supabase/migrations"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
OWNER=(-1 -c "SET SESSION AUTHORIZATION postgres" -c "SET search_path = ''")

# 00726's no-show check, as that migration creates it.
awk '/^CREATE OR REPLACE FUNCTION public._driver_cancellation_assess/{f=1} f{print} f&&/^\$fn\$;/{exit}' \
  "$M/00726_driver_cancellation_pause.sql" > "$TMP/assess.sql"
[ -s "$TMP/assess.sql" ] || { echo "could not find _driver_cancellation_assess in 00726"; exit 2; }

# $1: with 00739 applied (yes|no); $2: with 00726's check (yes|no).
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null 2>&1 || { echo "could not create $DB"; exit 2; }
  { db -1 -f "$BASE/scaffold.sql" -f "$BASE/tables.sql" -f "$BASE/live-bodies.sql" &&
    db "${OWNER[@]}" -f "$M/00683_support_ride_owner.sql" &&
    db "${OWNER[@]}" -f "$M/00688_support_help_email_now.sql" &&
    db "${OWNER[@]}" -f "$M/00695_support_alert_pickup_in_title.sql" &&
    db -f "$B739/scaffold-extra.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$B739/before-00769.sql" &&
    db "${OWNER[@]}" -f "$M/00769_guest_ride_slots.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$B739/live-bodies.sql" &&
    db -f "$B739/triggers.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$B739/after-00753.sql" &&
    db -f "$DIR/scaffold-extra.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/live-bodies.sql"; } >/dev/null 2>"$TMP/err" \
    || { grep -v NOTICE "$TMP/err" | head -5; echo "scaffold failed"; exit 2; }
  if [ "${1:-yes}" = yes ]; then
    db "${OWNER[@]}" -f "$M/00739_scheduled_rides_search_at_their_time.sql" >/dev/null 2>"$TMP/err" \
      || { grep -m3 ERROR "$TMP/err"; echo "00739 failed"; exit 2; }
  fi
  if [ "${2:-yes}" = yes ]; then
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$TMP/assess.sql" >/dev/null 2>"$TMP/err" \
      || { grep -m3 ERROR "$TMP/err"; echo "00726's check failed"; exit 2; }
  fi
}

# As in _template: psql exits 3 when a statement of tests.sql raised an error, which is a result. Any
# other failure (2: the connection was lost) means the rehearsal could not run: exit 2, never a FAIL.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

# psql exits 3 when a statement of the migration failed, which is a result. Any other failure is of the connection or of
# the machine: exit 2, never a FAIL.
applies() {
  local rc=0
  db "${OWNER[@]}" -f "$1" >/dev/null 2>"$TMP/err" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# Leaves the answer in REPLY: inside $( ) a lost connection could not stop the script.
read_db() { REPLY=$(db -c "$1") || { echo "could not read the database" >&2; exit 2; }; REPLY=${REPLY//$'\r'/}; }
setup() { db -c "$1" >/dev/null || { echo "could not set up a check" >&2; exit 2; }; }

fresh yes yes
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
if [ "$MIG" != none ]; then
  for pass in 1 2; do
    db "${OWNER[@]}" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi
run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}

if [ "$MIG" != none ]; then
  BODIES="SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE proname IN ('calculate_wait_charge','_active_ride_charge_preview','admin_advance_active_ride','_driver_cancellation_assess','_ride_wait_starts_at')"
  read_db "$BODIES"; want=$REPLY
  # A copy with Windows line ends patches the same.
  fresh yes yes
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
  applies "$TMP/crlf.sql" || fails="$fails"$'\n'"X1 a CRLF copy: $(grep -m1 ERROR "$TMP/err")"
  read_db "$BODIES"
  [ "$REPLY" = "$want" ] || fails="$fails"$'\n'"X1 the CRLF copy leaves other bodies"
  # Without 00739, or without 00726, it stops before changing anything.
  for missing in 00739 00726; do
    if [ $missing = 00739 ]; then fresh no yes; else fresh yes no; fi
    read_db "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.calculate_wait_charge(uuid)'::regprocedure"; before=$REPLY
    if applies "$MIG"; then fails="$fails"$'\n'"X2 applied without $missing";
    elif ! grep -q "00740 needs $missing applied first" "$TMP/err"; then fails="$fails"$'\n'"X2 without $missing: $(grep -m1 ERROR "$TMP/err")"; fi
    read_db "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.calculate_wait_charge(uuid)'::regprocedure"
    [ "$REPLY" = "$before" ] \
      || fails="$fails"$'\n'"X2 without $missing, calculate_wait_charge changed"
  done
  # A body nobody reviewed is not patched, and nothing else stays applied.
  fresh yes yes
  setup "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public._active_ride_charge_preview(public.rides,timestamptz)'::regprocedure), 'RETURN NULL;', 'RETURN NULL;  -- changed'); END \$x\$"
  if applies "$MIG"; then fails="$fails"$'\n'"X3 an unknown body was accepted";
  elif ! grep -q "_active_ride_charge_preview(public.rides,timestamptz) has a body this migration does not know" "$TMP/err"; then fails="$fails"$'\n'"X3 $(grep -m1 ERROR "$TMP/err")"; fi
  read_db "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.calculate_wait_charge(uuid)'::regprocedure"
  [ "$REPLY" = dcf518cffa45073e26fbd84833776bc5 ] \
    || fails="$fails"$'\n'"X3 calculate_wait_charge changed although the migration aborted"
  read_db "SELECT value FROM public.platform_config WHERE key = 'scheduled_search_lead_min'"
  [ "$REPLY" = 0 ] \
    || fails="$fails"$'\n'"X3 the lead changed although the migration aborted"
fi
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="$(sed '/^$/d' <<< "$fails")"
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
