#!/usr/bin/env bash
# Negative tests of 00713's self-checks: each case breaks one thing the migration must refuse, and
# the migration has to fail with the expected message.
#   supabase/tests/00713/negative.sh supabase/migrations/00713_vehicle_on_ride.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: negative.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00713_neg"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
}
failed=0
expect_fail() {  # $1 name, $2 SQL that breaks the database, $3 text the error must contain
  fresh
  db -c "$2" >/dev/null || { echo "could not prepare $1"; exit 2; }
  if out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1); then
    echo "FAIL $1: the migration did not refuse"; failed=1; return
  fi
  case "$out" in
    *"$3"*) echo "ok $1" ;;
    *) echo "FAIL $1: refused with another error: ${out//$'\r'/}"; failed=1 ;;
  esac
}

expect_fail "N1 a reader with an unknown body is not patched" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_shared_ride_by_token(text)'::regprocedure), 'LIMIT 1;', 'LIMIT  1;'); END \$x\$;" \
  "has an unknown body"

expect_fail "N2 a trigger that sorts before the client write guard" \
  "SET ROLE postgres; CREATE TRIGGER a_first BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_write_guard();" \
  "is not the first BEFORE UPDATE trigger"

expect_fail "N3 a backfill that changes another column" \
  "SET ROLE postgres; CREATE FUNCTION public.tg_touch() RETURNS trigger LANGUAGE plpgsql AS \$x\$ BEGIN NEW.pickup_address := 'changed'; RETURN NEW; END \$x\$; CREATE TRIGGER rides_zz_touch BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.tg_touch();" \
  "the backfill changed more than rides.vehicle_id"

expect_fail "N5 a client write guard that lets clients write vehicle_id" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_rides_client_write_guard()'::regprocedure), '''is_split'', ', '''is_split'', ''vehicle_id'', '); END \$x\$;" \
  "does not keep clients off rides.vehicle_id"

# The offer trigger is created by the migration itself, so this case edits a copy of it.
expect_fail_edited() {  # $1 name, $2 sed expression for the migration, $3 text the error must contain
  fresh
  local edited; edited="$(mktemp)"
  sed "$2" "$MIG" > "$edited"
  if cmp -s "$MIG" "$edited"; then echo "FAIL $1: the edit changed nothing"; failed=1; rm -f "$edited"; return; fi
  if out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$edited" 2>&1); then
    echo "FAIL $1: the migration did not refuse"; failed=1
  else
    case "$out" in
      *"$3"*) echo "ok $1" ;;
      *) echo "FAIL $1: refused with another error: ${out//$'\r'/}"; failed=1 ;;
    esac
  fi
  rm -f "$edited"
}

expect_fail_edited "N4 an offer trigger that misses re-armed offers" \
  's/BEFORE INSERT OR UPDATE OF status ON public.ride_offers/BEFORE INSERT ON public.ride_offers/' \
  "does not cover re-armed offers"

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
