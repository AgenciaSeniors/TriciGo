#!/usr/bin/env bash
# Negative tests of 00745's self-checks: each case breaks one thing the migration must refuse, and
# the migration has to fail with the expected message.
#   supabase/tests/00745/negative.sh supabase/migrations/00745_multi_vehicle_drivers.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: negative.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00745_neg"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
}
failed=0
check_out() {  # $1 name, $2 status of the migration run, $3 its output, $4 text the error must contain
  if [ "$2" -eq 0 ]; then echo "FAIL $1: the migration did not refuse"; failed=1; return; fi
  case "$3" in
    *"$4"*) echo "ok $1" ;;
    *) echo "FAIL $1: refused with another error: ${3//$'\r'/}"; failed=1 ;;
  esac
}
expect_fail() {  # $1 name, $2 SQL that breaks the database, $3 text the error must contain
  fresh
  db -c "$2" >/dev/null || { echo "could not prepare $1"; exit 2; }
  local out st
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1); st=$?
  check_out "$1" "$st" "$out" "$3"
}
# For what the migration creates itself, the case edits a copy of it.
expect_fail_edited() {  # $1 name, $2 sed expression for the migration, $3 text the error must contain
  fresh
  local edited out st; edited="$(mktemp)"
  sed "$2" "$MIG" > "$edited"
  if cmp -s "$MIG" "$edited"; then echo "FAIL $1: the edit changed nothing"; failed=1; rm -f "$edited"; return; fi
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$edited" 2>&1); st=$?
  rm -f "$edited"
  check_out "$1" "$st" "$out" "$3"
}

expect_fail "N1 00713 not applied" \
  "SET ROLE postgres; DROP FUNCTION public._vehicle_serves_ride(uuid, uuid, text) CASCADE;" \
  "00713 is not applied"

expect_fail "N2 a vehicle guard with an unknown body is not replaced" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_vehicles_client_guard()'::regprocedure), 'RETURN NEW;', 'RETURN  NEW;'); END \$x\$;" \
  "tg_vehicles_client_guard has an unknown body"

expect_fail "N3 a profile guard with an unknown body is not patched" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_driver_profiles_protect_admin_fields()'::regprocedure), 'RETURN NEW;', 'RETURN  NEW;'); END \$x\$;" \
  "tg_driver_profiles_protect_admin_fields() has an unknown body"

expect_fail "N4 a reclaim with an unknown body is not patched" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public._reclaim_released_ride(uuid)'::regprocedure), 'RETURN NULL;', 'RETURN  NULL;'); END \$x\$;" \
  "_reclaim_released_ride(uuid) has an unknown body"

expect_fail "N5 a driver with two active vehicles stops the migration" \
  "INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active) VALUES ('c0000000-0000-4000-8000-0000000000ff', 'b0000000-0000-4000-8000-000000000002', 'moto', 'K246810', true);" \
  "drivers with more than one active vehicle"

expect_fail "N6 an UPDATE policy the migration does not know" \
  "SET ROLE postgres; CREATE POLICY v_update_extra ON public.vehicles FOR UPDATE USING (true);" \
  "vehicles has an UPDATE policy this migration does not know"

expect_fail "N7 a disabled vehicle guard" \
  "SET ROLE postgres; ALTER TABLE public.vehicles DISABLE TRIGGER trg_vehicles_client_guard;" \
  "a trigger is missing or disabled"

expect_fail_edited "N8 a backfill that leaves an approved driver on a vehicle in review" \
  "s/SET review_status = 'approved', reviewed_at = coalesce(dp.approved_at, v.created_at)/SET review_status = 'pending', reviewed_at = coalesce(dp.approved_at, v.created_at)/" \
  "an approved driver works with a vehicle that is not approved"

expect_fail_edited "N9 a one-chosen index that is not unique" \
  "s/CREATE UNIQUE INDEX IF NOT EXISTS vehicles_one_chosen_per_driver/CREATE INDEX IF NOT EXISTS vehicles_one_chosen_per_driver/" \
  "the one-chosen-vehicle index is missing"

expect_fail_edited "N10 an internal function clients can run" \
  "s/^REVOKE ALL ON FUNCTION public._vehicle_online_check(uuid) FROM PUBLIC, anon, authenticated;/GRANT EXECUTE ON FUNCTION public._vehicle_online_check(uuid) TO authenticated;/" \
  "clients can execute public._vehicle_online_check(uuid)"

expect_fail_edited "N11 a driver RPC drivers cannot run" \
  "s/^GRANT EXECUTE ON FUNCTION public.set_current_vehicle(uuid) TO authenticated, service_role;/GRANT EXECUTE ON FUNCTION public.set_current_vehicle(uuid) TO service_role;/" \
  "wrong grants on public.set_current_vehicle(uuid)"

expect_fail_edited "N12 a guard body that is not the one of git" \
  "s/MESSAGE = 'Ese vehículo fue eliminado.',\$/MESSAGE = 'Este vehículo fue eliminado.',/" \
  "bodies are not the ones of git: public.tg_vehicles_client_guard()"

expect_fail_edited "N13 review notes clients can write"   "s/^GRANT SELECT ON public.vehicle_review_notes TO authenticated;/GRANT SELECT, INSERT ON public.vehicle_review_notes TO authenticated;/"   "vehicle_review_notes is open to clients"

expect_fail "N14 a review note left on the vehicle row"   "SET ROLE postgres; ALTER TABLE public.vehicles ADD COLUMN review_reason text;"   "vehicles keeps a review note that passengers could read"

expect_fail "N15 a Moto Deportiva pilot online with a Confort stops the migration" \
  "UPDATE public.driver_profiles SET is_online = true WHERE id = 'b0000000-0000-4000-8000-000000000012';" \
  "Moto Deportiva pilots online with a vehicle that is not a moto: b0000000-0000-4000-8000-000000000012"

expect_fail_edited "N16 the pilots' trigger missing" \
  "s/^CREATE OR REPLACE TRIGGER moto_deportiva_pilots_need_moto\$/CREATE OR REPLACE TRIGGER pilots_other_name/" \
  "a trigger is missing or disabled"

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
