#!/usr/bin/env bash
# Rehearsal runner for migration 00716 (TG-9 point 1: the "Conéctate" reminder of a delivery).
#   supabase/tests/00716/run.sh none
#       -> the 00714 scaffold + scaffold-extra.sql + 00714 applied, then the behaviour checks
#          (RED: a delivery wakes every driver of the vehicle type, with passenger text)
#   supabase/tests/00716/run.sh supabase/migrations/00716_reactivation_push_deliveries.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proofs (GREEN)
# 00716 patches the body 00714 leaves, so 00714 is always applied first. The migrations are
# applied as tricigo_owner, the scaffold's non-superuser owner (prod: postgres), with
# search_path = ''. Needs PostGIS.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00716/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BASE_MIG="$ROOT/supabase/migrations/00714_driver_reactivation_push_caps.sql"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr716}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
BASE_MD5=028212856e674508b0f386c9b836a1d6
NEW_MD5=169dbc8b959c8366565eca55a08ab6fc
PASS=0; FAIL=0
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ local out rc=0; out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | paste -sd';' -; exit "${PIPESTATUS[0]}" ) || rc=$?; check_rc "$rc" "${CHECK_NAME:-run}"; printf '%s\n' "$out"; }
val(){ local r CHECK_NAME="$1"; r=$(run "${4:-$DB}" "$2") || exit 2; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
apply_err(){ local out; if out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1); then echo applied;
             else check_rc "$?" "apply_err"; echo "$out" | tr -d '\r' | grep -m1 ERROR || true; fi; }
# A fresh database at the state prod will be in once 00714 is applied.
fresh(){ fresh_setup "$@" || { echo "scaffold failed" >&2; exit 2; }; }
fresh_setup(){ "$BIN/psql" $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || return 1
         "$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/../00714/scaffold.sql" -f "$DIR/scaffold-extra.sql" >/dev/null 2>&1 || return 1
         [ "$(apply_err "$1" "$BASE_MIG")" = applied ]; }

D(){ echo "'d0000000-0000-0000-0000-00000000000$1'"; }
# Seven approved, offline drivers:
#   D1 moto, no cargo            D2 moto, cargo up to 20 kg, comida/paquete_pequeno, 60x40x40 cm
#   D3 moto, cargo up to 5 kg    D4 triciclo, cargo up to 200 kg, every category, 200x150x150 cm
#   D5 moto, cargo, no category  D6 moto, cargo, comida, no weight limit declared
#   D7 auto, cargo up to 300 kg, comida
SEED="TRUNCATE driver_profiles, vehicles, rides, delivery_details, driver_reactivation_pushes, driver_heartbeat_log, test_http_calls, user_blocks;
INSERT INTO driver_profiles (id, user_id) SELECT ('d0000000-0000-0000-0000-00000000000' || n)::uuid, ('a0000000-0000-0000-0000-00000000000' || n)::uuid FROM generate_series(1, 7) n;
INSERT INTO vehicles (driver_id, type, accepts_cargo, max_cargo_weight_kg, accepted_cargo_categories, max_cargo_length_cm, max_cargo_width_cm, max_cargo_height_cm) VALUES
  ($(D 1), 'moto', false, NULL, NULL, NULL, NULL, NULL),
  ($(D 2), 'moto', true, 20, '{comida,paquete_pequeno}', 60, 40, 40),
  ($(D 3), 'moto', true, 5, '{comida,paquete_pequeno}', 60, 40, 40),
  ($(D 4), 'triciclo', true, 200, '{comida,documentos,fragil,paquete_grande,paquete_pequeno}', 200, 150, 150),
  ($(D 5), 'moto', true, 20, NULL, 60, 40, 40),
  ($(D 6), 'moto', true, NULL, '{comida}', 60, 40, 40),
  ($(D 7), 'auto', true, 300, '{comida}', 150, 100, 100);"
R(){ echo "'11111111-0000-0000-0000-00000000000$1'"; }
ride(){ echo "INSERT INTO rides (id, customer_id, status, service_type, ride_mode, created_at) VALUES ($(R $1), 'c0000000-0000-0000-0000-000000000001', 'searching', '$2', '$3', now() - interval '5 minutes');"; }
CALL="SELECT public.notify_offline_drivers_for_searching_rides()"
# Each push batch, oldest first: "<drivers>|<title>|<body>".
BATCHES="SELECT string_agg(b, ' / ' ORDER BY id) FROM (SELECT c.id, (SELECT string_agg(right(u, 1), ',' ORDER BY u) FROM jsonb_array_elements_text(c.body->'user_ids') u) || '|' || (c.body->>'title') || '|' || (c.body->>'body') AS b FROM test_http_calls c) x"
COOL="UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '31 minutes', pushes_today = 0;"
ENVIO_BODY='Conéctate en TriciGo para tomar el envío.'
VIAJE_BODY='Conéctate en TriciGo para tomar el viaje.'

checks(){
  local db="$1"
  # T1 a moto delivery of 10 kg of food: only D2's vehicle accepts cargo and fits it.
  run "$db" "$SEED $(ride 1 moto_standard cargo)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 1), 'comida', 10);" >/dev/null
  val "T1 a moto delivery wakes one driver" "$CALL" "1" "$db"
  val "T1 D2 alone, with delivery text" "$BATCHES" "2|📦 Un envío está buscando moto|$ENVIO_BODY" "$db"
  val "T1 the cooldown still holds" "$CALL" "0" "$db"

  # T2 a triciclo delivery whose delivery_details row is not there yet: dispatch does not offer
  # it (00512), so it wakes nobody; with the row, D4.
  run "$db" "$SEED $(ride 2 triciclo_basico cargo)" >/dev/null || exit 2
  val "T2 a delivery without delivery_details wakes nobody" "$CALL" "0" "$db"
  run "$db" "INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 2), 'paquete_grande', 50);" >/dev/null || exit 2
  val "T2 with the row, D4" "$CALL" "1" "$db"
  val "T2 the triciclo delivery text" "$BATCHES" "4|📦 Un envío está buscando triciclo|$ENVIO_BODY" "$db"

  # T3 a passenger moto ride: every moto driver, as before.
  run "$db" "$SEED $(ride 3 moto_standard passenger)" >/dev/null || exit 2
  val "T3 a passenger ride wakes every moto driver" "$CALL" "5" "$db"
  val "T3 one batch, with passenger text" "$BATCHES" "1,2,3,5,6|🚕 Un pasajero está buscando moto|$VIAJE_BODY" "$db"

  # T4 a moto delivery and a passenger moto ride at once: the delivery batch goes first; the
  # cooldown keeps D2 out of the passenger batch.
  run "$db" "$SEED $(ride 1 moto_standard cargo) $(ride 3 moto_standard passenger)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 1), 'comida', 10);" >/dev/null
  val "T4 five drivers in all" "$CALL" "5" "$db"
  val "T4 the delivery batch first, then the passenger one" "$BATCHES" "2|📦 Un envío está buscando moto|$ENVIO_BODY / 1,3,5,6|🚕 Un pasajero está buscando moto|$VIAJE_BODY" "$db"

  # T5 a 'mensajeria' ride (no vehicle chosen): any cargo vehicle that fits 100 kg of food.
  run "$db" "$SEED $(ride 4 mensajeria passenger)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 4), 'comida', 100);" >/dev/null
  val "T5 a mensajeria ride wakes D4 and D7" "$CALL" "2" "$db"
  val "T5 with the generic delivery text" "$BATCHES" "4,7|📦 Un envío está buscando conductor|$ENVIO_BODY" "$db"

  # T6 the measures count: 70 cm long is more than D2's 60.
  run "$db" "$SEED $(ride 1 moto_standard cargo)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg, package_length_cm) VALUES ($(R 1), 'comida', 10, 70);" >/dev/null
  val "T6 a package longer than any moto takes wakes nobody" "$CALL" "0" "$db"
  run "$db" "UPDATE delivery_details SET package_length_cm = 50;" >/dev/null || exit 2
  val "T6 at 50 cm, D2" "$CALL" "1" "$db"

  # T9 a delivery that states nothing about the package still needs a vehicle that accepts
  # cargo: the four cargo motos, not D1.
  run "$db" "$SEED $(ride 1 moto_standard cargo)
             INSERT INTO delivery_details (ride_id) VALUES ($(R 1));" >/dev/null
  val "T9 nothing sent before the call" "$BATCHES" "" "$db"
  val "T9 a delivery with no package data wakes the four cargo motos" "$CALL" "4" "$db"
  val "T9 D2, D3, D5 and D6" "$BATCHES" "2,3,5,6|📦 Un envío está buscando moto|$ENVIO_BODY" "$db"

  # T10 a category no moto accepts: D2 and D3 take comida and paquete_pequeno, D6 only comida.
  run "$db" "$SEED $(ride 1 moto_standard cargo)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 1), 'fragil', 1);" >/dev/null
  val "T10 a fragile package no moto accepts wakes nobody" "$CALL" "0" "$db"

  # T11 a passenger reminder comes from a passenger ride. The only passenger moto ride is from
  # a customer who blocked D1; a delivery from someone else does not make D1 eligible for it.
  run "$db" "$SEED $(ride 1 moto_standard cargo) $(ride 3 moto_standard passenger)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 1), 'comida', 10);
             UPDATE rides SET customer_id = 'c0000000-0000-0000-0000-000000000002' WHERE id = $(R 1);
             INSERT INTO user_blocks VALUES ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001');" >/dev/null
  val "T11 D1 is not reminded of a ride whose customer blocked him" "$CALL; $BATCHES" "4;2|📦 Un envío está buscando moto|$ENVIO_BODY / 3,5,6|🚕 Un pasajero está buscando moto|$VIAJE_BODY" "$db"

  # T7 the 00714 daily cap still applies to deliveries: once D2 had 2 reminders today, no more.
  run "$db" "$SEED $(ride 1 moto_standard cargo)
             INSERT INTO delivery_details (ride_id, package_category, estimated_weight_kg) VALUES ($(R 1), 'comida', 10);" >/dev/null
  val "T7 D2 is reminded" "$CALL" "1" "$db"
  run "$db" "$COOL UPDATE driver_reactivation_pushes SET pushes_today = 2, push_day = (now() AT TIME ZONE 'America/Havana')::date;" >/dev/null || exit 2
  val "T7 the daily cap still holds" "$CALL" "0" "$db"

  # T8 the kill switch still stops everything.
  run "$db" "$COOL UPDATE platform_config SET value = 'false' WHERE key = 'reactivation_push_enabled';" >/dev/null || exit 2
  val "T8 the kill switch" "$CALL" "0" "$db"
  run "$db" "UPDATE platform_config SET value = 'true' WHERE key = 'reactivation_push_enabled';" >/dev/null || exit 2
}

echo "== reset database =="
fresh $DB || { echo "scaffold or 00714 failed"; exit 1; }
val "S0 the scaffold carries the body 00714 leaves" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "$BASE_MD5"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the patched body" "SELECT md5(prosrc) || '/' || prosecdef FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "$NEW_MD5/true"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proofs =="
  # Prod as it is today, without 00714: the migration refuses to patch.
  "$BIN/psql" $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS ${DB}n" -c "CREATE DATABASE ${DB}n" >/dev/null 2>&1 || { echo "could not create scaffold database" >&2; exit 2; }
  "$BIN/psql" $CONN -d ${DB}n -qAt -v ON_ERROR_STOP=1 -f "$DIR/../00714/scaffold.sql" -f "$DIR/scaffold-extra.sql" >/dev/null 2>&1 || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}n "$MIG") || exit 2
  if echo "$r" | grep -q "apply 00714 first"; then ok "N1 without 00714 the migration stops"; else ko "N1 without 00714 the migration stops" "$r"; fi
  val "N1 and leaves the body as it was" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "dc738b434302e9f010ca8ff28d72b125" ${DB}n
  # A body someone else changed after 00714: the migration refuses too.
  fresh ${DB}m || { echo "scaffold failed" >&2; exit 2; }
  run ${DB}m "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.notify_offline_drivers_for_searching_rides()'::regprocedure), 'v_total        INT := 0;', 'v_total        INT := 0; -- someone else'); END \$m\$;" >/dev/null || exit 2
  r=$(apply_err ${DB}m "$MIG") || exit 2
  if echo "$r" | grep -q "not the body 00714 leaves"; then ok "N2 an unknown body stops the migration"; else ko "N2 an unknown body stops the migration" "$r"; fi
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
