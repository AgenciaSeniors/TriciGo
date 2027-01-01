#!/usr/bin/env bash
# Rehearsal of 00739 (scheduled rides search at their time). The base is the 00683 rehearsal's
# scaffold with 00683, 00688 and 00695 applied, which leaves the support functions as prod has them,
# plus the live bodies of the dispatch (live-bodies.sql; the migration itself compares their md5).
#   supabase/tests/00739/run.sh none                         -> must FAIL (exit 1)
#   supabase/tests/00739/run.sh supabase/migrations/<file>   -> migration twice + tests, a CRLF copy on a
#                                                              fresh database, an unknown body refused, a schema
#                                                              without 00769 refused: must PASS
# The base applies the real 00769 (before-00769.sql holds what it reads from production), as in
# production, where 00769 was applied on 2026-12-13 and 00781 on 2026-12-18.
# Exit 0 pass, 1 a check or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB=rehearsal_00739
BASE="$DIR/../00683"
M="$ROOT/supabase/migrations"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
OWNER=(-1 -c "SET SESSION AUTHORIZATION postgres" -c "SET search_path = ''")

# fresh [without-00769]: the production base. With the argument, the schema before 00769 (TG-10), to
# show that 00739 stops there instead of half applying.
fresh() {
  local with769=1
  [ "${1:-}" = without-00769 ] && with769=0
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null 2>&1 || { echo "could not create $DB"; exit 2; }
  { db -1 -f "$BASE/scaffold.sql" -f "$BASE/tables.sql" -f "$BASE/live-bodies.sql" &&
    db "${OWNER[@]}" -f "$M/00683_support_ride_owner.sql" &&
    db "${OWNER[@]}" -f "$M/00688_support_help_email_now.sql" &&
    db "${OWNER[@]}" -f "$M/00695_support_alert_pickup_in_title.sql" &&
    db -f "$DIR/scaffold-extra.sql" &&
    { [ "$with769" = 0 ] || {
      db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/before-00769.sql" &&
      db "${OWNER[@]}" -f "$M/00769_guest_ride_slots.sql"; }; } &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/live-bodies.sql" &&
    db -f "$DIR/triggers.sql" &&
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$DIR/after-00753.sql"; } >/dev/null 2>"$TMP/err" || { grep -v NOTICE "$TMP/err" | head -5; echo "scaffold failed"; exit 2; }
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

fresh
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
  # F4: a driver accepts while the rider confirms "it is free". The cancellation waits for the
  # acceptance, sees it and cancels nothing.
  read_db "SELECT rehearsal.ask(now() + interval '1 hour')"; ride=$REPLY
  setup "SELECT rehearsal.opened('$ride', interval '0', interval '10 minutes')"
  db -c "BEGIN; UPDATE public.rides SET status = 'accepted', accepted_at = now() - interval '5 minutes', driver_id = 'd7390000-0000-4000-8000-000000000001' WHERE id = '$ride'; SELECT pg_sleep(3); COMMIT;" >/dev/null 2>"$TMP/accept" &
  accept=$!
  held=0
  for _ in $(seq 50); do
    held=$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'" | tr -d '\r')
    [ "$held" = 1 ] && break
    sleep 0.1
  done
  rc=0; answer=$(db -c "SELECT rehearsal.cancel('$ride')" 2>&1) || rc=$?; answer=${answer//$'\r'/}
  accepted=0; wait "$accept" || accepted=$?
  for code in "$rc" "$accepted"; do
    [ "$code" -eq 0 ] || [ "$code" -eq 3 ] || { echo "could not run F4 (psql exited $code)" >&2; exit 2; }
  done
  [ "$accepted" -eq 0 ] || fails="$fails"$'\n'"F4 the acceptance failed: $(head -1 "$TMP/accept")"
  read_db "SELECT status FROM public.rides WHERE id = '$ride'"; after=$REPLY
  [ "$held" = 1 ] && [ "$answer" = '{"error": "ride_changed", "status": "accepted"}' ] && [ "$after" = accepted ] \
    || fails="$fails"$'\n'"F4 accepted meanwhile: held=$held answer=$answer ride=$after"

  # A copy with Windows line ends patches the same: its md5 checks hold.
  fresh
  sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
  applies "$TMP/crlf.sql" || fails="$fails"$'\n'"X1 a CRLF copy: $(grep -m1 ERROR "$TMP/err")"
  # A body nobody reviewed is not patched, and nothing else stays applied.
  fresh
  setup "CREATE OR REPLACE FUNCTION public.notify_ride_status_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS 'BEGIN RETURN NEW; END'"
  if applies "$MIG"; then fails="$fails"$'\n'"X2 an unknown body was accepted";
  elif ! grep -q "notify_ride_status_change() has a body this migration does not know" "$TMP/err"; then fails="$fails"$'\n'"X2 $(grep -m1 ERROR "$TMP/err")"; fi
  read_db "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.dispatch_ride(uuid,integer)'::regprocedure"
  [ "$REPLY" = 6ac19b4d0e78d2d52ea6dce74d4665f9 ] \
    || fails="$fails"$'\n'"X3 dispatch_ride changed although the migration aborted"
  # Without 00738 it stops too: the support page would keep another clock.
  fresh
  setup "DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.admin_ride_assist_context(uuid)'::regprocedure), '-- 00738:', '-- before:'); END \$x\$"
  if applies "$MIG"; then fails="$fails"$'\n'"X4 applied without 00738";
  elif ! grep -q "admin_ride_assist_context(uuid) has a body this migration does not know" "$TMP/err"; then fails="$fails"$'\n'"X4 $(grep -m1 ERROR "$TMP/err")"; fi
  # X6: 00739 needs 00769 (applied in production on 2026-12-13). Without it, it stops with its own
  # sentence and leaves nothing applied (cross-review pr1434-tg90-v5, B1).
  fresh without-00769
  if applies "$MIG"; then fails="$fails"$'\n'"X6 applied without 00769";
  elif ! grep -q "rides.requester_rides_along is missing; apply 00769 first" "$TMP/err"; then fails="$fails"$'\n'"X6 $(grep -m1 ERROR "$TMP/err")"; fi
  read_db "SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.rides'::regclass AND attname IN ('search_started_at', 'requester_rides_along') AND NOT attisdropped"
  [ "$REPLY" = 0 ] \
    || fails="$fails"$'\n'"X6 a column stayed although the migration aborted"
  read_db "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.dispatch_ride(uuid,integer)'::regprocedure"
  [ "$REPLY" = 6ac19b4d0e78d2d52ea6dce74d4665f9 ] \
    || fails="$fails"$'\n'"X6 dispatch_ride changed although the migration aborted"
  read_db "SELECT count(*) FROM pg_class WHERE relname IN ('scheduled_ride_notices', 'rides_one_active_per_customer_slot')"
  [ "$REPLY" = 0 ] \
    || fails="$fails"$'\n'"X6 a table or index stayed although the migration aborted"
  # With 00781 (TG-4) in either order: supabase/tests/00739/composite.sh.
  "$DIR/composite.sh" > "$TMP/composite" 2>&1 || fails="$fails"$'\n'"X5 with 00781: $(grep -m3 -v '^$' "$TMP/composite" | tr '\n' ' ')"
fi
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="$(sed '/^$/d' <<< "$fails")"
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
