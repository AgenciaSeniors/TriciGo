#!/usr/bin/env bash
# Rehearsal of migration 00773 (create_ride_with_stops, TG-10). Postgres 16 + PostGIS.
#   supabase/tests/00773/run.sh none                                      -> scaffold only: the function is missing, must FAIL
#   supabase/tests/00773/run.sh supabase/migrations/00773_create_ride_with_stops.sql -> must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PY="${PYTHON:-python3}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
DB="rehearsal_00773"
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
# One psql call, its output (stdout and stderr, no CR) in OUT. psql exits 2 when it could not connect
# or lost the connection, and 126 or higher when it could not execute or was killed: the rehearsal could not run, so stop with exit 2 and the message on stderr,
# never a FAIL line (CI takes exit 1 with a FAIL line as the expected RED; supabase/tests/README.md).
# Exit 1 or 3 is a statement that raised an error: a result the checks read. Called in this shell,
# not in $(...), so the exit stops the script.
OUT=""
sql(){ local rc; OUT=$("$@" 2>&1); rc=$?; OUT=$(printf '%s\n' "$OUT" | tr -d '\r')
  if [ "$rc" -eq 2 ] || [ "$rc" -ge 126 ]; then echo "could not run check ${CHECK_NAME:-sql} (psql exited $rc)" >&2; printf '%s\n' "$OUT" >&2; exit 2; fi; }
val(){ local r CHECK_NAME="$1"; sql $P -c "$2"; r=$(printf '%s\n' "$OUT" | paste -sd';' -); if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
hasv(){ local r CHECK_NAME="$1"; sql $P -v VERBOSITY=verbose -c "$2"; r=$(printf '%s\n' "$OUT" | paste -sd' ' -); if echo "$r" | grep -Eq "$3"; then ok "$1"; else ko "$1" "no /$3/ in: $r"; fi; }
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
L1=e1000000-0000-4000-8000-0000000000c1
W1=f1000000-0000-4000-8000-000000000001

# A passenger ride as createRide sends it: the quote (2500 CUP) minus the stop's surcharge.
ride(){ printf '{"id":"%s","customer_id":"%s","service_type":"moto_standard","payment_method":"cash","pickup_location":"POINT(-82.3599 23.1352)","pickup_address":"Capitolio","dropoff_location":"POINT(-82.3964 23.1375)","dropoff_address":"Hotel Nacional","estimated_fare_cup":2000,"estimated_fare_trc":2000,"ride_mode":"passenger","rider_preferences":null,"pickup_notes":"portón azul","is_scheduled":false,"scheduled_at":null,"status":"searching"%s}' "$1" "$2" "${3:-}"; }
stop(){ printf '{"sort_order":%s,"location":"POINT(%s 23.1360)","address":"Parada %s"%s}' "$1" "$2" "$1" "${3:-}"; }
call(){ printf "SELECT %s FROM public.create_ride_with_stops('%s'::jsonb, '%s'::jsonb)" "$1" "$2" "$3"; }
FN="public.create_ride_with_stops(jsonb,jsonb)"

build(){
  local p="$BIN/psql $CONN -d $1 -qAt -v ON_ERROR_STOP=1"
  $BIN/psql $CONN -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1" >/dev/null || { echo "could not create $1" >&2; exit 2; }
  $p -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
}
drop_db(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" >/dev/null 2>&1; }

echo "== build =="
build "$DB"

val "C1 the old path: a ride whose second request (its stop) never came searches without the stop, at 2000 CUP" \
  "BEGIN; $(as $RIDER_A) INSERT INTO public.rides (id, customer_id, service_type, pickup_location, dropoff_location, estimated_fare_cup)
     VALUES ('$L1', '$RIDER_A', 'moto_standard', 'POINT(-82.3599 23.1352)', 'POINT(-82.3964 23.1375)', 2000); COMMIT;
   SELECT r.status || '|' || r.estimated_fare_cup || '|' || (SELECT count(*) FROM public.ride_waypoints w WHERE w.ride_id = r.id)
   FROM public.rides r WHERE r.id = '$L1'" \
  "searching|2000|0"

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

echo "== a ride is created with its stops in one call (cross-review B1) =="
val "A1 the call returns the ride read again after its stop: the quote of 2500 CUP, searching" \
  "BEGIN; $(as $RIDER_A) $(call "id || '|' || ride_mode || '|' || status || '|' || estimated_fare_cup" "$(ride $R1 $RIDER_A)" "[$(stop 0 -82.3700)]"); COMMIT;" \
  "$R1|passenger|searching|2500"
val "A2 another session sees the ride with its stop and its fare: a lost answer leaves a whole booking" \
  "SELECT r.estimated_fare_cup || '|' || (SELECT count(*) FROM public.ride_waypoints w WHERE w.ride_id = r.id)
   FROM public.rides r WHERE r.id = '$R1'" \
  "2500|1"
hasv "A3 the app's retry with the same ride id is refused by the primary key, not booked twice" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R1 $RIDER_A)" "[$(stop 0 -82.3700)]"); ROLLBACK;" \
  "23505.*rides_pkey"
val "A4 after the retry: still one ride and one stop" \
  "SELECT (SELECT count(*) FROM public.rides WHERE id = '$R1') || '|' || (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$R1')" \
  "1|1"
val "A5 the stops are the new ride's, in the order sent, with their point and the id sent, whatever ride_id the client sent" \
  "BEGIN; $(as $RIDER_B) $(call "id" "$(ride $R2 $RIDER_B)" "[$(stop 0 -82.3700 ",\"id\":\"$W1\",\"ride_id\":\"$R1\""),$(stop 1 -82.3800)]"); COMMIT;
   SELECT string_agg(sort_order || ':' || address || ':' || ST_AsText(location), ',' ORDER BY sort_order) || '|'
          || (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$R1') || '|'
          || (SELECT ride_id FROM public.ride_waypoints WHERE id = '$W1')
   FROM public.ride_waypoints WHERE ride_id = '$R2'" \
  "$R2;0:Parada 0:POINT(-82.37 23.136),1:Parada 1:POINT(-82.38 23.136)|1|$R2"
val "A6 the stop's own client guard ran: the server's created_at, no arrival" \
  "BEGIN; $(as $RIDER_B) $(call "id" "$(ride $R3 $RIDER_B)" "[$(stop 0 -82.3700 ',"arrived_at":"2026-12-01T10:00:00Z","created_at":"2020-01-01T00:00:00Z"')]"); COMMIT;
   SELECT (arrived_at IS NULL) || '|' || (created_at > now() - interval '1 hour') FROM public.ride_waypoints WHERE ride_id = '$R3'" \
  "$R3;true|true"
val "A7 the values went in with their types: geography, enum, jsonb null, text" \
  "SELECT ST_AsText(pickup_location) || '|' || payment_method || '|' || (rider_preferences IS NULL) || '|' || pickup_notes
   FROM public.rides WHERE id = '$R1'" \
  "POINT(-82.3599 23.1352)|cash|true|portón azul"
val "K1 known, unchanged: the ride's insert dispatches it before the stop (the offer push carries the fare without it)" \
  "SELECT string_agg(outcome || ':' || fare || ':' || stops, ',' ORDER BY n) FROM public.dispatch_log WHERE ride_id = '$R1'" \
  "dispatched:2000:0"

echo "== it is the caller's insert: RLS, grants and client guards apply =="
val "I1 a driver_id sent by the client is cleared by the client guard on rides (SECURITY DEFINER would keep it)" \
  "BEGIN; $(as $RIDER_A) $(call "coalesce(driver_id::text, 'none')" "$(ride $R4 $RIDER_A ",\"driver_id\":\"$DRIVER_DP\"")" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "none"
hasv "I2 a ride in another person's name is refused by r_insert" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R4 $RIDER_B)" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "42501.*row-level security policy for table \"rides\""
hasv "I3 anon may not call it" \
  "BEGIN; SET LOCAL ROLE anon; $(call "id" "$(ride $R4 $RIDER_A)" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "42501.*permission denied for function create_ride_with_stops"
hasv "I4 without a session it says so" \
  "BEGIN; SET LOCAL ROLE authenticated; $(call "id" "$(ride $R4 $RIDER_A)" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "42501.*Inicia sesión para pedir un viaje.*not_authenticated"

echo "== all or nothing =="
hasv "W1 a fourth stop is refused by the stops' guard" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R5 $RIDER_A)" "[$(stop 0 -82.37),$(stop 1 -82.38),$(stop 2 -82.39),$(stop 3 -82.40)]"); ROLLBACK;" \
  "P0001.*como máximo 3 paradas.*waypoint_limit"
hasv "W2 an unknown stop column is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R5 $RIDER_A)" "[$(stop 0 -82.37 ',"sneaky":1')]"); ROLLBACK;" \
  "42703.*ride_waypoints has no column sneaky.*waypoint_column_unknown"
hasv "W3 stops that are not an array are refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R5 $RIDER_A)" "$(stop 0 -82.37)"); ROLLBACK;" \
  "22023.*waypoints_payload_invalid"
hasv "W4 no stops is refused: a ride without stops is a plain insert" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R5 $RIDER_A)" "[]"); ROLLBACK;" \
  "22023.*waypoints_payload_invalid"
hasv "W5 a stop that is not an object is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R5 $RIDER_A)" "[1]"); ROLLBACK;" \
  "22023.*waypoints_payload_invalid"
hasv "W6 a stop that cannot be saved undoes the whole booking" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R5 $RIDER_A)" '[{"sort_order":0,"location":"nowhere","address":"X"}]'); COMMIT;" \
  "XX000.*parse error - invalid geometry"
hasv "N1 a delivery is refused: it goes through create_ride_with_delivery with its package" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A | sed 's/"ride_mode":"passenger"/"ride_mode":"cargo"/')" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "22023.*cargo_ride_not_allowed"
hasv "N2 an unknown ride column is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "$(ride $R6 $RIDER_A ',"sneaky":1')" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "42703.*rides has no column sneaky.*ride_column_unknown"
hasv "N3 a ride that is not an object is refused" \
  "BEGIN; $(as $RIDER_A) $(call "id" "[]" "[$(stop 0 -82.37)]"); ROLLBACK;" \
  "22023.*ride_payload_invalid"
val "N4 none of the refused calls left a ride or a stop" \
  "SELECT (SELECT count(*) FROM public.rides WHERE id IN ('$R4', '$R5', '$R6')) || '|'
          || (SELECT count(*) FROM public.ride_waypoints WHERE ride_id IN ('$R4', '$R5', '$R6'))" \
  "0|0"

if [ "$MIG" != "none" ]; then
  echo "== negative test of the check (fresh database, nothing applied) =="
  NEG="${DB}_neg"; build "$NEG"
  PN="$BIN/psql $CONN -d $NEG -qAt -v ON_ERROR_STOP=1"
  sql $PN -1 -c "SET ROLE postgres; DROP TRIGGER trg_recalc_fare_on_waypoint_change ON public.ride_waypoints;" -f "$MIG"; r=$OUT
  if echo "$r" | grep -qF "00773: trg_recalc_fare_on_waypoint_change is missing or does not fire"; then ok "G1 without the stops' fare trigger the migration stops"
  else ko "G1 trigger check" "$r"; fi
  sql $PN -1 -c "SET ROLE postgres; ALTER TABLE public.ride_waypoints DISABLE TRIGGER trg_recalc_fare_on_waypoint_change;" -f "$MIG"; r=$OUT
  if echo "$r" | grep -qF "00773: trg_recalc_fare_on_waypoint_change is missing or does not fire"; then ok "G2 with the stops' fare trigger disabled the migration stops"
  else ko "G2 trigger check" "$r"; fi
  sql $PN -1 -c "SET ROLE postgres; ALTER TABLE public.ride_waypoints ENABLE REPLICA TRIGGER trg_recalc_fare_on_waypoint_change;" -f "$MIG"; r=$OUT
  if echo "$r" | grep -qF "00773: trg_recalc_fare_on_waypoint_change is missing or does not fire"; then ok "G3 a replica-only fare trigger (never fires in a session) stops the migration"
  else ko "G3 trigger check" "$r"; fi
  sql $PN -1 -c "SET ROLE postgres; CREATE FUNCTION public.create_ride_with_stops(p_ride jsonb) RETURNS public.rides LANGUAGE sql AS 'SELECT NULL::public.rides';" -f "$MIG"; r=$OUT
  if echo "$r" | grep -qF "00773: create_ride_with_stops has to exist once"; then ok "G4 a second version by the same name stops the migration (PostgREST would find two)"
  else ko "G4 overload check" "$r"; fi
  sql $PN -c "SELECT to_regprocedure('$FN') IS NULL"; r=$OUT
  if [ "$r" = "t" ]; then ok "G5 a stopped migration leaves nothing behind"; else ko "G5 rollback" "got [$r]"; fi
  drop_db "$NEG"

  echo "== CRLF copy on a fresh database =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT
  "$PY" -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n'); open(sys.argv[2],'wb').write(d.replace(b'\n',b'\r\n'))" "$MIG" "$CRLF"
  XDB="${DB}_crlf"; build "$XDB"
  PX="$BIN/psql $CONN -d $XDB -qAt -v ON_ERROR_STOP=1"
  rc=0; $PX -1 -c "SET ROLE postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?; check_rc "$rc" "the CRLF copy"
  if [ "$rc" -eq 0 ]; then
    r=$($PX -c "BEGIN; $(as $RIDER_A) $(call "estimated_fare_cup" "$(ride $R7 $RIDER_A)" "[$(stop 0 -82.37)]"); COMMIT;
                SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$R7'" 2>&1 | tr -d '\r' | paste -sd';' -; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
    if [ "$r" = "2500;1" ]; then ok "X1 the CRLF copy applies and creates a ride with its stop"; else ko "X1 CRLF" "got [$r]"; fi
  else ko "X1 CRLF" "the CRLF copy did not apply"; fi
  rm -f "$CRLF"; drop_db "$XDB"
fi

drop_db "$DB"
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ] || exit 1
