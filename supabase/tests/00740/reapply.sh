#!/usr/bin/env bash
# Applying 00740 a second time, after the apps and the panel used it, changes no row: the backfill
# runs on the first application only. Then the control: the same against a copy without that
# guard must change rows (a vehicle added after the first application gets removed), so the first
# result comes from the guard.
#   supabase/tests/00740/reapply.sh supabase/migrations/00740_multi_vehicle_drivers.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: reapply.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00740_reapply"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
snapshot() {
  db -c "SELECT md5(coalesce((SELECT string_agg(t::text, ',' ORDER BY t.id) FROM public.vehicles t), ''))
            || md5(coalesce((SELECT string_agg(t::text, ',' ORDER BY t.id) FROM public.driver_documents t), ''))
            || md5(coalesce((SELECT string_agg(t::text, ',' ORDER BY t.id) FROM public.admin_actions t), ''))"
}
run() {  # $1 migration file; prints "same" or "changed: <vehicle 101 after>"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || { echo "first application failed"; exit 2; }
  # What happens after the first application: Daniel (approved) adds an auto, which waits for its
  # review; an operator approves it (not chosen); Dana uploads a vehicle photo before she has a
  # vehicle; Diego's shared plate stays unconfirmed.
  db -c "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000011', true);
         INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES
           ('c0000000-0000-4000-8000-000000000101', 'b0000000-0000-4000-8000-000000000001', 'auto', 'K101101');
         INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name, vehicle_id) VALUES
           ('b0000000-0000-4000-8000-000000000001', 'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_photo/9-a.jpg', 'a.jpg', 'c0000000-0000-4000-8000-000000000101'),
           ('b0000000-0000-4000-8000-000000000001', 'vehicle_registration', 'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_registration/9-c.jpg', 'c.jpg', 'c0000000-0000-4000-8000-000000000101');
         COMMIT;" >/dev/null || { echo "could not add the auto"; exit 2; }
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('c0000000-0000-4000-8000-000000000101')")
  db -c "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000002', true);
         SELECT public.ops_review_vehicle('c0000000-0000-4000-8000-000000000101', 'approve', '$tok'); COMMIT;" >/dev/null || { echo "could not approve"; exit 2; }
  db -c "INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name) VALUES
           ('b0000000-0000-4000-8000-000000000009', 'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000009/vehicle_photo/1-x.jpg', 'x.jpg');" >/dev/null \
    || { echo "could not add Dana's photo"; exit 2; }
  local before after
  before=$(snapshot)
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || { echo "second application failed"; exit 2; }
  after=$(snapshot)
  if [ "$before" = "$after" ]; then echo "same"
  else echo "changed: $(db -c "SELECT review_status || ' removed=' || coalesce(removed_at::text, 'no') FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101'")"; fi
}

failed=0
res=$(run "$MIG")
case "$res" in same) echo "ok A1 a second application changes no row" ;; *) echo "FAIL A1 a second application changes no row: $res"; failed=1 ;; esac

edited="$(mktemp)"
sed "s/IF current_setting('tricigo.m00740_backfill', true) IS DISTINCT FROM 'run' THEN/IF false THEN/" "$MIG" > "$edited"
if cmp -s "$MIG" "$edited"; then echo "FAIL A2: the edit changed nothing"; failed=1
else
  res=$(run "$edited")
  case "$res" in "changed: approved removed="2*) echo "ok A2 without the guard, the added auto gets removed" ;; *) echo "FAIL A2 without the guard, the added auto gets removed: $res"; failed=1 ;; esac
fi
rm -f "$edited"
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
