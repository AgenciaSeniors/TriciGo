#!/usr/bin/env bash
# Rehearsal of 00821 (the offer push says what the offer card says, TG-102). Contract: supabase/tests/README.md.
#   supabase/tests/00821/run.sh none | supabase/migrations/<file>
# Connection: PGHOST, PGPORT, PGUSER, PGBIN, as in supabase/tests/_template/run.sh.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
}
# As suite: psql exits 3 when the migration raised an error; any other failure is of the connection or of the machine.
apply() {
  local rc=0
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not apply $(basename "$1") (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
# The database and the CRLF copy go away on every exit, an early one included.
TMP=
trap '[ -z "$TMP" ] || rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT

# tests.sql on the current database; its failures go to $found.
suite() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  [ "$rc" -eq 0 ] || { echo "FAIL tests.sql raised an error"; exit 1; }
  found=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
  found=${found//$'\r'/}
}
fail_table() {
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         CREATE TABLE rehearsal.card_case (ride_mode text, payment_method text, is_split boolean, estimated int, discount int, shared int,
           partner int, promo_code boolean, fare text, paid_back text, n int GENERATED ALWAYS AS IDENTITY)" >/dev/null \
    || { echo "could not create the tables of the rehearsal"; exit 2; }
  # The rides whose card the driver app's test draws.
  db -c "COPY rehearsal.card_case (ride_mode, payment_method, is_split, estimated, discount, shared, partner, promo_code, fare, paid_back)
         FROM STDIN WITH (FORMAT csv, DELIMITER '|', HEADER)" < "$DIR/card-cases.psv" >/dev/null \
    || { echo "could not read card-cases.psv"; exit 2; }
}

fresh
fail_table

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    apply "$MIG" || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

suite
fails="$found"

if [ "$MIG" != none ]; then
  TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
  # A copy saved with Windows line ends gives the same functions.
  sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
  fresh
  if apply "$TMP/crlf.sql" && apply "$TMP/crlf.sql"; then
    got=$(db -c "SELECT string_agg(md5(prosrc), ',' ORDER BY proname) FROM pg_proc WHERE oid IN
                 ('public.notify_driver_new_offer()'::regprocedure, 'public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure)") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    want=$(grep -oE '^  -> [0-9a-f]{32}|^--     -> [0-9a-f]{32}' "$MIG" | grep -oE '[0-9a-f]{32}' | paste -sd, -)
    # notify (n...) sorts after admin (a...): reverse the header's order.
    want="$(echo "$want" | cut -d, -f2),$(echo "$want" | cut -d, -f1)"
    [ "$got" = "$want" ] || fails+=$'\n'"CRLF copy: bodies $got, want $want"
    crs=$(db -c "SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND position(chr(13) IN prosrc) > 0") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
    [ "$crs" = 0 ] || fails+=$'\n'"CRLF copy: $crs functions keep a carriage return"
  else
    fails+=$'\n'"CRLF copy: the migration failed"
  fi
  # 00816 changes the same assignment. Applied before this one, the texts are the same.
  fresh
  db -f "$DIR/after-00816.sql" >/dev/null || { echo "could not apply after-00816.sql"; exit 2; }
  if apply "$MIG" && apply "$MIG"; then
    fail_table
    suite
    [ -z "$found" ] || fails+=$'\n'"$(echo "$found" | sed 's/^/after 00816: /')"
  else
    fails+=$'\n'"after 00816: the migration failed"
  fi
  # A body it does not know: it stops, with nothing applied.
  fresh
  db -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.notify_driver_new_offer()'::regprocedure),
         'Viaje disponible cerca', 'Viaje cerca'); END \$x\$;" >/dev/null || { echo "could not change the body"; exit 2; }
  if apply "$MIG"; then
    fails+=$'\n'"unknown body: the migration ran"
  else
    left=$(db -c "SELECT count(*) FROM pg_proc WHERE proname = '_offer_push_fare'")
    [ "$left" = 0 ] || fails+=$'\n'"unknown body: the migration left _offer_push_fare behind"
  fi
  # The same with the assignment, which is patched second.
  fresh
  db -c "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.admin_assign_ride_to_driver(uuid,uuid,text)'::regprocedure),
         'Abre la app.', 'Abre TriciGo.'); END \$x\$;" >/dev/null || { echo "could not change the assignment"; exit 2; }
  if apply "$MIG"; then
    fails+=$'\n'"unknown assignment: the migration ran"
  else
    left=$(db -c "SELECT count(*) FROM pg_proc WHERE proname = '_offer_push_fare' OR position('-- 00821' IN prosrc) > 0")
    [ "$left" = 0 ] || fails+=$'\n'"unknown assignment: the migration left $left functions behind"
  fi
  # What the checks at the end look at: each one, broken after the first run, stops the second.
  for broken in "ALTER FUNCTION public.notify_driver_new_offer() SECURITY INVOKER" \
                "ALTER FUNCTION public.admin_assign_ride_to_driver(uuid,uuid,text) OWNER TO service_role" \
                "GRANT EXECUTE ON FUNCTION public.notify_driver_new_offer() TO authenticated" \
                "GRANT EXECUTE ON FUNCTION public.admin_assign_ride_to_driver(uuid,uuid,text) TO anon" \
                "REVOKE EXECUTE ON FUNCTION public.admin_assign_ride_to_driver(uuid,uuid,text) FROM authenticated"; do
    fresh
    apply "$MIG" || { fails+=$'\n'"checks: the migration failed"; break; }
    db -c "$broken" >/dev/null || { echo "could not run: $broken"; exit 2; }
    ! apply "$MIG" || fails+=$'\n'"checks: the migration accepted: $broken"
  done
  # Another setting of the function is kept; a search_path that is not public, pg_catalog stops it.
  fresh
  db -c "ALTER FUNCTION public.notify_driver_new_offer() SET statement_timeout = '5s'" >/dev/null || { echo "could not set a setting"; exit 2; }
  if apply "$MIG"; then
    kept=$(db -c "SELECT array_to_string(proconfig, ',') FROM pg_proc WHERE oid = 'public.notify_driver_new_offer()'::regprocedure")
    [ "$kept" = "search_path=public, pg_catalog,statement_timeout=5s" ] || fails+=$'\n'"other setting: got $kept"
  else
    fails+=$'\n'"other setting: the migration refused a function with another setting"
  fi
  fresh
  db -c "ALTER FUNCTION public.notify_driver_new_offer() SET search_path = public" >/dev/null || { echo "could not set search_path"; exit 2; }
  if apply "$MIG"; then
    fails+=$'\n'"search_path: the migration accepted search_path=public"
  fi
  fresh
  db -c "ALTER FUNCTION public.admin_assign_ride_to_driver(uuid,uuid,text) SET search_path = pg_catalog, public" >/dev/null || { echo "could not set search_path"; exit 2; }
  if apply "$MIG"; then
    fails+=$'\n'"search_path: the migration accepted another order on the assignment"
  fi
  # Applied by a role that is not postgres, the pushes could not call the helpers: it stops, whole.
  fresh
  if db -1 -f "$MIG" >/dev/null 2>&1; then
    fails+=$'\n'"another role: the migration ran as a role whose helpers postgres cannot execute"
  else
    left=$(db -c "SELECT count(*) FROM pg_proc WHERE proname = '_offer_push_fare'")
    [ "$left" = 0 ] || fails+=$'\n'"another role: the migration left _offer_push_fare behind"
  fi
fi

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
fails="$(echo "$fails" | sed '/^$/d')"
if [ -n "$fails" ]; then
  echo "$fails" | sed 's/^/FAIL /'
  echo "FAIL $(echo "$fails" | wc -l) check(s)"
  exit 1
fi
echo "PASS"
