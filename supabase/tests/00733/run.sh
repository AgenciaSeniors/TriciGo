#!/usr/bin/env bash
# Rehearsal runner for migration 00733 (a delivery, its stops and its package details in one transaction, TG-117).
# Local Postgres 16 or 17 with PostGIS, no Supabase stack.
#   supabase/tests/00733/run.sh none
#       -> scaffold + tests (RED: create_ride_with_delivery does not exist)
#   supabase/tests/00733/run.sh supabase/migrations/00733_create_ride_with_delivery.sql
#       -> scaffold + migration x2 (idempotency) + tests (GREEN), then the negative test of the
#          trigger check and a CRLF copy, each on a fresh database.
# The migration runs as postgres, the scaffold's non-superuser owner. The rider's calls run as
# authenticated, under RLS, as PostgREST runs an RPC.
# Env: PGBIN (default /usr/lib/postgresql/16/bin), PGPORT (5433), PGHOST (127.0.0.1), PGUSER
# (pgtest, a superuser), PYTHON (python3).
# Exit 0 pass, 1 a check or the migration failed, 2 the rehearsal could not run.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PY="${PYTHON:-python3}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
DB="rehearsal_00733"
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
val(){ local r rc=0 CHECK_NAME="$1"; r=$($P -c "$2" 2>&1 | tr -d '\r' | paste -sd';' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
hasv(){ local r rc=0 CHECK_NAME="$1"; r=$($P -v VERBOSITY=verbose -c "$2" 2>&1 | tr -d '\r' | paste -sd' ' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if echo "$r" | grep -Eq "$3"; then ok "$1"; else ko "$1" "no /$3/ in: $r"; fi; }
as(){ printf "SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated;" "$1"; }

RIDER_A=a0000000-0000-4000-8000-0000000000a1
RIDER_B=b0000000-0000-4000-8000-0000000000b2
DRIVER_DP=d1000000-0000-4000-8000-0000000000d4
R1=e1000000-0000-4000-8000-000000000001
R2=e1000000-0000-4000-8000-000000000002
R3=e1000000-0000-4000-8000-000000000003
R4=e1000000-0000-4000-8000-000000000004
R5=e1000000-0000-4000-8000-000000000005
R6=e1000000-0000-4000-8000-000000000006
R7=e1000000-0000-4000-8000-000000000007
R8=e1000000-0000-4000-8000-000000000008
R9=e1000000-0000-4000-8000-000000000009
R10=e1000000-0000-4000-8000-000000000010
R11=e1000000-0000-4000-8000-000000000011
R12=e1000000-0000-4000-8000-000000000012
L1=e1000000-0000-4000-8000-0000000000c1

# ride ID [EXTRA_JSON]: the body createRide sends for a delivery (ride id fixed for the checks)
ride(){ printf '{"id":"%s","customer_id":"%s","service_type":"moto_standard","payment_method":"cash","pickup_location":"POINT(-82.3599 23.1352)","pickup_address":"Capitolio","dropoff_location":"POINT(-82.3964 23.1375)","dropoff_address":"Hotel Nacional","estimated_fare_cup":2000,"estimated_fare_trc":2000,"ride_mode":"cargo","rider_preferences":null,"pickup_notes":"portón azul","is_scheduled":false,"scheduled_at":null,"status":"searching"%s}' "$1" "$2" "${3:-}"; }
# delivery [EXTRA_JSON]
delivery(){ printf '{"package_description":"Sobre","recipient_name":"Ana","recipient_phone":"+5355551234","estimated_weight_kg":1.5,"special_instructions":null,"package_category":"documentos","package_length_cm":30,"package_width_cm":null,"package_height_cm":null,"client_accompanies":false,"delivery_vehicle_type":"moto"%s}' "${1:-}"; }
call(){ printf "SELECT %s FROM public.create_ride_with_delivery('%s'::jsonb, '%s'::jsonb)" "$1" "$2" "$3"; }
# call3 COLUMNS RIDE DELIVERY STOPS: the same with p_waypoints
call3(){ printf "SELECT %s FROM public.create_ride_with_delivery('%s'::jsonb, '%s'::jsonb, '%s'::jsonb)" "$1" "$2" "$3" "$4"; }
# stop SORT_ORDER LNG [EXTRA_JSON]: one stop as createRide sends it
stop(){ printf '{"sort_order":%s,"location":"POINT(%s 23.1360)","address":"Parada %s"%s}' "$1" "$2" "$1" "${3:-}"; }
FN="public.create_ride_with_delivery(jsonb,jsonb,jsonb)"

build(){
  local p="$BIN/psql $CONN -d $1 -qAt -v ON_ERROR_STOP=1"
  $BIN/psql $CONN -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1" >/dev/null || { echo "could not create $1" >&2; exit 2; }
  $p -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
}
drop_db(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" >/dev/null 2>&1; }

echo "== build =="
build "$DB"

# Control, with or without the migration: the two-request path. The first request (the ride)
# commits and its answer is lost, so the second (the details) never comes. The delivery is
# deferred and never offered. This is the bug the migration takes away.
val "C1 the old path: a delivery whose second request never came waits with no details and no offer" \
  "BEGIN; $(as $RIDER_A) INSERT INTO public.rides (id, customer_id, service_type, pickup_location, dropoff_location, ride_mode)
     VALUES ('$L1', '$RIDER_A', 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 'cargo'); COMMIT;
   SELECT r.status || '|' || (SELECT count(*) FROM public.delivery_details d WHERE d.ride_id = r.id) || '|'
          || (SELECT string_agg(outcome, ',' ORDER BY n) FROM public.dispatch_log l WHERE l.ride_id = r.id)
   FROM public.rides r WHERE r.id = '$L1'" \
  "searching|0|deferred"

if [ "$MIG" != "none" ]; then
  echo "== apply migration (1st, one transaction, as postgres) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass 1)"; exit 1; }
  echo "== apply migration (2nd, idempotency) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass 2, not idempotent)"; exit 1; }
fi

echo "== the function =="
val "F1 it exists, runs as the caller and with the request's search_path" \
  "SELECT p.prosecdef || '|' || array_to_string(p.proconfig, ',') FROM pg_proc p
   WHERE p.oid = to_regprocedure('$FN')" \
  "false|search_path=public, extensions"
val "F2 authenticated may execute it; anon, service_role and PUBLIC may not" \
  "SELECT has_function_privilege('authenticated', f, 'EXECUTE') || '|' || has_function_privilege('anon', f, 'EXECUTE') || '|'
          || has_function_privilege('service_role', f, 'EXECUTE') || '|'
          || EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) x WHERE p.oid = f AND x.grantee = 0)
   FROM to_regprocedure('$FN') f" \
  "true|false|false|false"

echo "== a delivery is created with its details in one call =="
val "A1 the call returns the ride, already dispatched (dispatch_round read again after the details)" \
  "BEGIN; $(as $RIDER_A) $(call "id || '|' || ride_mode || '|' || status || '|' || dispatch_round" "$(ride $R1 $RIDER_A)" "$(delivery ',"delivery_otp_validated_at":"2026-12-01T10:00:00Z","pickup_photo_url":"https://x.supabase.co/x.jpg"')"); COMMIT;" \
  "$R1|cargo|searching|1"
val "A2 the details are there, for that ride" \
  "SELECT recipient_name || '|' || recipient_phone || '|' || estimated_weight_kg || '|' || package_length_cm || '|' || delivery_vehicle_type
   FROM public.delivery_details WHERE ride_id = '$R1'" \
  "Ana|+5355551234|1.5|30|moto"
val "A3 the client guard on delivery_details ran: server OTP, no validation, no photo" \
  "SELECT (delivery_otp ~ '^[0-9]{4}$') || '|' || (delivery_otp_validated_at IS NULL) || '|' || coalesce(pickup_photo_url, '-')
   FROM public.delivery_details WHERE ride_id = '$R1'" \
  "true|true|-"
val "A4 the ride's insert deferred, the details' insert dispatched with the specs, in the same call" \
  "SELECT string_agg(outcome || ':' || has_details, ',' ORDER BY n) FROM public.dispatch_log WHERE ride_id = '$R1'" \
  "deferred:false,dispatched:true"
val "A5 the values went in with their types: geography, enum, jsonb null, text" \
  "SELECT ST_AsText(pickup_location) || '|' || payment_method || '|' || (rider_preferences IS NULL) || '|' || pickup_notes
   FROM public.rides WHERE id = '$R1'" \
  "POINT(-82.3599 23.1352)|cash|true|portón azul"
val "A6 a scheduled delivery gets its details and is not offered before its time" \
  "BEGIN; $(as $RIDER_B) $(call "id" "$(ride $R5 $RIDER_B ',"is_scheduled":true,"scheduled_at":"2099-01-01T10:00:00Z"' | sed 's/"is_scheduled":false,"scheduled_at":null,//')" "$(delivery)"); COMMIT;
   SELECT (SELECT count(*) FROM public.delivery_details WHERE ride_id = '$R5') || '|' || (SELECT count(*) FROM public.dispatch_log WHERE ride_id = '$R5')" \
  "$R5;1|0"

echo "== the stops go in with the delivery, before its details (cross-review R1) =="
# Each stop adds 500 CUP in the scaffold's stand-in of the fare recalc. The dispatch has to see
# the stops and their surcharge: before 00733 the stops went in before the details, and the
# driver app keeps the first copy of an offer it already holds.
val "W1 a delivery with two stops is offered with both stops and their surcharge" \
  "BEGIN; $(as $RIDER_A) $(call3 "estimated_fare_cup" "$(ride $R8 $RIDER_A)" "$(delivery)" "[$(stop 0 -82.3700),$(stop 1 -82.3800)]"); COMMIT;
   SELECT string_agg(outcome || ':' || fare || ':' || stops, ',' ORDER BY n) FROM public.dispatch_log WHERE ride_id = '$R8'" \
  "3000;deferred:2000:0,dispatched:3000:2"
val "W2 the stops are the new ride's, in the order sent, with their point, whatever ride_id the client sent" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R9 $RIDER_A)" "$(delivery)" "[$(stop 0 -82.3700 ",\"ride_id\":\"$R1\""),$(stop 1 -82.3800)]"); COMMIT;
   SELECT string_agg(sort_order || ':' || address || ':' || ST_AsText(location), ',' ORDER BY sort_order) || '|'
          || (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$R1')
   FROM public.ride_waypoints WHERE ride_id = '$R9'" \
  "$R9;0:Parada 0:POINT(-82.37 23.136),1:Parada 1:POINT(-82.38 23.136)|0"
val "W3 the stop's own client guard ran: the server's created_at, no arrival" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R10 $RIDER_A)" "$(delivery)" "[$(stop 0 -82.3700 ',"arrived_at":"2026-12-01T10:00:00Z","created_at":"2020-01-01T00:00:00Z"')]"); COMMIT;
   SELECT (arrived_at IS NULL) || '|' || (created_at > now() - interval '1 hour') FROM public.ride_waypoints WHERE ride_id = '$R10'" \
  "$R10;true|true"
val "W4 no stops, or a JSON null, is a delivery without stops" \
  "BEGIN; $(as $RIDER_B) $(call3 "estimated_fare_cup" "$(ride $R11 $RIDER_B)" "$(delivery)" "null"); COMMIT;
   SELECT string_agg(outcome || ':' || stops, ',' ORDER BY n) FROM public.dispatch_log WHERE ride_id = '$R11'" \
  "2000;deferred:0,dispatched:0"
hasv "W5 a fourth stop is refused by the stops' guard, and nothing is left" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R12 $RIDER_A)" "$(delivery)" "[$(stop 0 -82.37),$(stop 1 -82.38),$(stop 2 -82.39),$(stop 3 -82.40)]"); ROLLBACK;" \
  "P0001.*como máximo 3 paradas.*waypoint_limit"
hasv "W6 an unknown stop column is refused" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R12 $RIDER_A)" "$(delivery)" "[$(stop 0 -82.37 ',"sneaky":1')]"); ROLLBACK;" \
  "42703.*ride_waypoints has no column sneaky.*waypoint_column_unknown"
hasv "W7 stops that are not an array are refused" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R12 $RIDER_A)" "$(delivery)" "$(stop 0 -82.37)"); ROLLBACK;" \
  "22023.*waypoints_payload_invalid"
hasv "W8 a stop that is not an object is refused" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R12 $RIDER_A)" "$(delivery)" "[1]"); ROLLBACK;" \
  "22023.*waypoints_payload_invalid"
hasv "W9 a stop that cannot be saved undoes the whole booking" \
  "BEGIN; $(as $RIDER_A) $(call3 "id" "$(ride $R12 $RIDER_A)" "$(delivery)" '[{"sort_order":0,"location":"nowhere","address":"X"}]'); ROLLBACK;" \
  "XX000.*parse error - invalid geometry"
val "W10 none of the refused calls with stops left a ride, a stop or details" \
  "SELECT (SELECT count(*) FROM public.rides WHERE id = '$R12') || '|' || (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$R12')
          || '|' || (SELECT count(*) FROM public.delivery_details WHERE ride_id = '$R12')" \
  "0|0|0"

echo "== it is the caller's insert: RLS, grants and client guards apply =="
val "I1 a driver_id sent by the client is cleared by the client guard on rides (SECURITY DEFINER would keep it)" \
  "BEGIN; $(as $RIDER_A) $(call "coalesce(driver_id::text, 'none')" "$(ride $R2 $RIDER_A ",\"driver_id\":\"$DRIVER_DP\"")" "$(delivery)"); ROLLBACK;" \
  "none"
hasv "I2 a ride in another person's name is refused by r_insert" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R2 $RIDER_B)" "$(delivery)"); ROLLBACK;" \
  "42501.*row-level security policy for table \"rides\""
hasv "I3 anon may not call it" \
  "BEGIN; SET LOCAL ROLE anon; $(call "id" "$(ride $R2 $RIDER_A)" "$(delivery)"); ROLLBACK;" \
  "42501.*permission denied for function create_ride_with_delivery"
hasv "I4 without a session it says so" \
  "BEGIN; SET LOCAL ROLE authenticated; $(call "id" "$(ride $R2 $RIDER_A)" "$(delivery)"); ROLLBACK;" \
  "42501.*Inicia sesión para pedir un envío.*not_authenticated"
val "I5 the details always belong to the new ride, whatever ride_id the client sent" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R4 $RIDER_A)" "$(delivery ",\"ride_id\":\"$R1\"")"); COMMIT;
   SELECT (SELECT count(*) FROM public.delivery_details WHERE ride_id = '$R4') || '|' || (SELECT count(*) FROM public.delivery_details WHERE ride_id = '$R1')" \
  "$R4;1|1"

echo "== all or nothing =="
hasv "N1 details that cannot be saved fail the call with a sentence for the rider and the original error" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R3 $RIDER_A)" "$(delivery | sed 's/"estimated_weight_kg":1.5/"estimated_weight_kg":"mucho"/')"); ROLLBACK;" \
  "22P02.*No se pudieron guardar los datos del envío.*delivery_details_invalid.*invalid input syntax for type numeric"
val "N2 the ride of N1 does not exist, nor a dispatch of it: the function does not swallow the error" \
  "SELECT (SELECT count(*) FROM public.rides WHERE id = '$R3') || '|' || (SELECT count(*) FROM public.dispatch_log WHERE ride_id = '$R3')" \
  "0|0"
hasv "N3 a passenger ride is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A | sed 's/"ride_mode":"cargo"/"ride_mode":"passenger"/')" "$(delivery)"); ROLLBACK;" \
  "22023.*cargo_ride_required"
hasv "N4 an unknown ride column is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A ',"sneaky":1')" "$(delivery)"); ROLLBACK;" \
  "42703.*rides has no column sneaky.*ride_column_unknown"
hasv "N5 an unknown delivery column is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A)" "$(delivery ',"sneaky":1')"); ROLLBACK;" \
  "42703.*delivery_details has no column sneaky.*delivery_column_unknown"
hasv "N6 a delivery that is not an object is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A)" "[]"); ROLLBACK;" \
  "22023.*delivery_payload_invalid"
# A failure that says nothing about the package (here a serialization failure, 40001) leaves the
# function unchanged: wrapped, the rider would read "Revisa el paquete" for a retryable error.
r=$($P -v VERBOSITY=verbose -c "BEGIN;
   CREATE FUNCTION pg_temp.boom() RETURNS trigger LANGUAGE plpgsql AS \$b\$ BEGIN RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'busy'; END \$b\$;
   CREATE TRIGGER boom BEFORE INSERT ON public.delivery_details FOR EACH ROW EXECUTE FUNCTION pg_temp.boom();
   $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A)" "$(delivery)"); ROLLBACK;" 2>&1 | tr -d '\r' | paste -sd' ' -; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
if echo "$r" | grep -q "40001: busy" && ! echo "$r" | grep -q "delivery_details_invalid"; then
  ok "N7 a retryable failure (40001) in the details leaves unchanged, not as a package error"
else ko "N7 retryable failure" "$r"; fi
val "N8 none of the refused calls left a ride" \
  "SELECT count(*) FROM public.rides WHERE id IN ('$R2', '$R3', '$R6', '$R7')" "0"

if [ "$MIG" != "none" ]; then
  echo "== negative test of the check (fresh database, nothing applied) =="
  NEG="${DB}_neg"; build "$NEG"
  PN="$BIN/psql $CONN -d $NEG -qAt -v ON_ERROR_STOP=1"
  r=$($PN -1 -c "SET ROLE postgres; DROP TRIGGER trg_dispatch_on_delivery_details ON public.delivery_details;" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -qF "00733: trg_dispatch_on_delivery_details is missing or does not fire"; then ok "G1 without the dispatch trigger the migration stops"
  else ko "G1 trigger check" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; ALTER TABLE public.delivery_details DISABLE TRIGGER trg_dispatch_on_delivery_details;" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -qF "00733: trg_dispatch_on_delivery_details is missing or does not fire"; then ok "G2 with the dispatch trigger disabled the migration stops"
  else ko "G2 trigger check" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; ALTER TABLE public.delivery_details ENABLE REPLICA TRIGGER trg_dispatch_on_delivery_details;" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -qF "00733: trg_dispatch_on_delivery_details is missing or does not fire"; then ok "G3 a replica-only dispatch trigger (never fires in a session) stops the migration"
  else ko "G3 trigger check" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; DROP TRIGGER trg_recalc_fare_on_waypoint_change ON public.ride_waypoints;" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -qF "00733: trg_recalc_fare_on_waypoint_change is missing or does not fire"; then ok "G5 without the stops' fare trigger the migration stops"
  else ko "G5 stop trigger check" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; CREATE FUNCTION public.create_ride_with_delivery(p_ride jsonb, p_delivery jsonb) RETURNS public.rides LANGUAGE sql AS 'SELECT NULL::public.rides';" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -qF "00733: create_ride_with_delivery has to exist once"; then ok "G6 an older two-argument version stops the migration (PostgREST would find two)"
  else ko "G6 overload check" "$r"; fi
  r=$($PN -c "SELECT to_regprocedure('$FN') IS NULL" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if [ "$r" = "t" ]; then ok "G4 a stopped migration leaves nothing behind"; else ko "G4 rollback" "got [$r]"; fi
  drop_db "$NEG"

  echo "== CRLF copy on a fresh database =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT
  "$PY" -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n'); open(sys.argv[2],'wb').write(d.replace(b'\n',b'\r\n'))" "$MIG" "$CRLF"
  XDB="${DB}_crlf"; build "$XDB"
  PX="$BIN/psql $CONN -d $XDB -qAt -v ON_ERROR_STOP=1"
  rc=0; $PX -1 -c "SET ROLE postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?; check_rc "$rc" "the CRLF copy"
  if [ "$rc" -eq 0 ]; then
    r=$($PX -c "BEGIN; $(as $RIDER_A) $(call "dispatch_round" "$(ride $R7 $RIDER_A)" "$(delivery)"); COMMIT;
                SELECT count(*) FROM public.delivery_details WHERE ride_id = '$R7'" 2>&1 | tr -d '\r' | paste -sd';' -; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
    if [ "$r" = "1;1" ]; then ok "X1 the CRLF copy applies and creates a delivery with its details"; else ko "X1 CRLF" "got [$r]"; fi
  else ko "X1 CRLF" "the CRLF copy did not apply"; fi
  rm -f "$CRLF"; drop_db "$XDB"
fi

drop_db "$DB"
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ] || exit 1
