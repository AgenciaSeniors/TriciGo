#!/usr/bin/env bash
# Rehearsal runner for migration 00692 (local Postgres 16 + PostGIS).
#   supabase/tests/00692/run.sh none                                                     -> RED
#   supabase/tests/00692/run.sh supabase/migrations/00692_trail_current_driver_only.sql  -> GREEN (+ x2, CRLF, negatives)
# Base: the 00659 scaffold + migration (update_ride_status_v2 as it was before 00692), then
# scaffold-extra.sql and live-bodies.sql (the other five functions as they were before 00692).
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> supabase/tests/00692/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB=pr692
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
PASS=0; FAIL=0
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ local out rc=0; out=$($BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | paste -sd';' -; exit "${PIPESTATUS[0]}" ) || rc=$?; check_rc "$rc" "${CHECK_NAME:-run}"; printf '%s\n' "$out"; }
val(){ local r CHECK_NAME="$1"; r=$(run "${4:-$DB}" "$2") || exit 2; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
err(){ local r CHECK_NAME="$1"; r=$(run "${4:-$DB}" "$2") || exit 2; if echo "$r" | grep -q "$3"; then ok "$1"; else ko "$1" "expected an error like [$3], got [$r]"; fi; }

RIDER=a0000000-0000-4000-8000-000000000001
DIEGO=d0000000-0000-4000-8000-000000000001     # the ride's current driver
ANA=d0000000-0000-4000-8000-000000000002       # the driver the ride was taken from
ADMIN=e0000000-0000-4000-8000-000000000001
DP_DIEGO=dd000000-0000-4000-8000-000000000001
DP_ANA=dd000000-0000-4000-8000-000000000002
ARR=22222222-0000-4000-8000-000000000001       # Diego's, driver_en_route; only Ana's point at the pickup
TRAIL=22222222-0000-4000-8000-000000000002     # Diego's, in_progress; Ana's points, then Diego's
NODRV=22222222-0000-4000-8000-000000000003     # cancelled while searching: no driver, Ana's points
P(){ echo "ST_SetSRID(ST_MakePoint($1,$2),4326)::geography"; }
PT_A=$(P -82.3666 23.1357)   # pickup (Capitolio)
PT_B=$(P -82.3816 23.1418)   # dropoff (Hotel Nacional)
Q1=$(P -82.3666 23.1357); Q2=$(P -82.3696 23.1357)                   # Diego, 10 and 9 min ago
A1=$(P -82.3600 23.1300); A2=$(P -82.3630 23.1300)                   # Ana, 20 and 19 min ago
AL=$(P -82.3500 23.1200)                                              # Ana, phone clock an hour ahead
PT(){ echo "INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at) VALUES ('$1', '$2', $3, $4);"; }

# as UID SQL -> SQL as authenticated with JWT subject UID; rolled back.
as(){ printf "BEGIN; SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated; %s ROLLBACK;" "$1" "$2"; }

fresh(){ fresh_setup "$@" || { echo "scaffold failed" >&2; exit 2; }; }
fresh_setup(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/00659/scaffold.sql" >/dev/null 2>&1 || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$ROOT/supabase/migrations/00659_ride_trail_guards.sql" >/dev/null 2>&1 || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/scaffold-extra.sql" >/dev/null 2>&1 || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/live-bodies.sql" >/dev/null 2>&1 || return 1
  # Since 00686 prod keeps the points of the driver a ride was taken from; the 00659 base would
  # drop them, so the setup writes the points with triggers off.
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.users (id, role, full_name) VALUES
    ('$RIDER','customer','Rider'), ('$DIEGO','driver','Diego'), ('$ANA','driver','Ana'), ('$ADMIN','admin','Admin');
  INSERT INTO public.driver_profiles (id, user_id) VALUES ('$DP_DIEGO','$DIEGO'), ('$DP_ANA','$ANA');
  INSERT INTO public.rides (id, customer_id, driver_id, status, pickup_location, dropoff_location, accepted_at, pickup_at, share_token, canceled_at) VALUES
    ('$ARR', '$RIDER', '$DP_DIEGO', 'driver_en_route', $PT_A, $PT_B, now() - interval '25 minutes', NULL, NULL, NULL),
    ('$TRAIL', '$RIDER', '$DP_DIEGO', 'in_progress', $PT_A, $PT_B, now() - interval '40 minutes', now() - interval '30 minutes', 'tok-trail', NULL),
    ('$NODRV', '$RIDER', NULL, 'canceled', $PT_A, $PT_B, NULL, NULL, NULL, now());
  SET session_replication_role = replica;
  $(PT $ARR $DP_ANA "$PT_A" "now() - interval '5 minutes'")
  $(PT $TRAIL $DP_ANA "$A1" "now() - interval '20 minutes'")
  $(PT $TRAIL $DP_ANA "$A2" "now() - interval '19 minutes'")
  $(PT $TRAIL $DP_DIEGO "$Q1" "now() - interval '10 minutes'")
  $(PT $TRAIL $DP_DIEGO "$Q2" "now() - interval '9 minutes'")
  $(PT $TRAIL $DP_ANA "$AL" "now() + interval '60 minutes'")
  $(PT $NODRV $DP_ANA "$A1" "now() - interval '20 minutes'")
  $(PT $NODRV $DP_ANA "$A2" "now() - interval '19 minutes'")
  SET session_replication_role = origin;" >/dev/null 2>&1 || return 1; }

apply(){ $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1 | tr -d '\r' | grep -v '^$'; return ${PIPESTATUS[0]}; }

BODIES="SELECT string_agg(proname || ':' || md5(prosrc), ' ' ORDER BY proname) FROM pg_proc
  WHERE pronamespace = 'public'::regnamespace AND proname IN ('admin_get_ride_track','calculate_ride_distance',
  'check_stuck_active_rides','compute_ride_trail_distance_m','get_shared_trip_state','update_ride_status_v2');"
PRE="admin_get_ride_track:1dd58e5e47e1be44060de1312a42d04d calculate_ride_distance:02532e947c3b120bb666d52ddaa4400c check_stuck_active_rides:bb84304cf98114f9597c8a68f6f0cee5 compute_ride_trail_distance_m:998812627ebecafc302397e20f0f3d6d get_shared_trip_state:02cd9bbddd0c4a13477ee015e3a662d0 update_ride_status_v2:1b51ff1040421c99e94c8bff15e2acff"
POST="admin_get_ride_track:838355cb2b5a6b9682c4bcf39da4c3c3 calculate_ride_distance:b3e8adb5970ec1dd3668c0bda235808c check_stuck_active_rides:f045c051e36ac172b13eb1d78bc655f9 compute_ride_trail_distance_m:45f4502efae8d6d5cad69af8188bca69 get_shared_trip_state:da39d1ed1c135fd9119a73db143981ba update_ride_status_v2:e856be9516009c86bb038c0cbb90f4c9"

fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S1 the six functions have the bodies prod had before 00692" "$BODIES" "$PRE"
val "S2 the setup kept every point (8)" "SELECT count(*) FROM public.ride_location_events;" "8"

if [ "$MIG" != "none" ]; then
  apply $DB "$MIG" >/dev/null || { echo "migration failed"; exit 1; }
  apply $DB "$MIG" >/dev/null || { echo "migration NOT idempotent"; exit 1; }
  val "M1 the migration, applied twice, leaves prod's bodies" "$BODIES" "$POST"
fi

echo "== arrival proof =="
err "U1 a point of the driver the ride was taken from does not prove the new driver's arrival" \
  "$(as $DIEGO "SELECT public.update_ride_status_v2('$ARR', 'arrived_at_pickup', NULL, NULL);")" "gps_required"
val "U2 the driver's own point at the pickup still does" \
  "$(as $DIEGO "$(PT $ARR $DP_DIEGO "$PT_A" "now() - interval '1 minute'")
     SELECT public.update_ride_status_v2('$ARR', 'arrived_at_pickup', NULL, NULL) ->> 'new_status';")" "arrived_at_pickup"

echo "== the trail is the current driver's =="
val "D1 compute_ride_trail_distance_m counts only the current driver's points" \
  "SELECT public.compute_ride_trail_distance_m('$TRAIL', now() - interval '30 minutes') = round(ST_Distance($Q1, $Q2))::integer;" "t"
val "D2 calculate_ride_distance too (distance and point count)" \
  "SELECT (distance_m = ST_Distance($Q1, $Q2)::integer) || '|' || point_count FROM public.calculate_ride_distance('$TRAIL');" "true|2"
val "D3 the shared link shows the current driver, not a later point of the previous one" \
  "SELECT round(driver_lng::numeric, 4) || '|' || round(driver_lat::numeric, 4) FROM public.get_shared_trip_state('tok-trail');" "-82.3696|23.1357"
val "D4 the panel track has only the current driver's points" \
  "$(as $ADMIN "SELECT count(*) FROM public.admin_get_ride_track('$TRAIL');")" "2"
val "D5 a ride with no driver keeps all its points on the panel" \
  "$(as $ADMIN "SELECT count(*) FROM public.admin_get_ride_track('$NODRV');")" "2"
val "D6 and in calculate_ride_distance" \
  "SELECT point_count FROM public.calculate_ride_distance('$NODRV');" "2"
val "D7 the stuck-ride alert reads only the current driver's points (both reads)" \
  "SELECT (length(prosrc) - length(replace(prosrc, 'le.driver_id IS NOT DISTINCT FROM COALESCE(v_ride.driver_id, le.driver_id)', '')))
          / length('le.driver_id IS NOT DISTINCT FROM COALESCE(v_ride.driver_id, le.driver_id)')
   FROM pg_proc WHERE oid = 'public.check_stuck_active_rides()'::regprocedure;" "2"

if [ "$MIG" != "none" ]; then
  echo "== a copy with Windows line ends applies the same =="
  CRLF_DB=pr692crlf; fresh $CRLF_DB || { echo "scaffold failed" >&2; exit 2; }
  sed 's/$/\r/' "$MIG" > "$DIR/.crlf.sql"; apply $CRLF_DB "$DIR/.crlf.sql" >/dev/null && ok "X1 CRLF copy applies" || ko "X1 CRLF copy applies" "failed"
  rm -f "$DIR/.crlf.sql"
  val "X2 and leaves the same bodies" "$BODIES" "$POST" $CRLF_DB
  echo "== a live body the migration does not know stops it =="
  NEG_DB=pr692neg
  # negcase <name> <sql run on a fresh base before the migration> <error the migration must stop with>
  negcase(){ local out rc
    fresh $NEG_DB || { echo "scaffold failed" >&2; exit 2; }
    run $NEG_DB "$2" >/dev/null || exit 2
    out=$(apply $NEG_DB "$MIG" 2>&1); rc=$?; check_rc "$rc" "$1"
    if [ $rc -ne 0 ] && echo "$out" | grep -q "$3"; then ok "$1"
    else ko "$1" "rc=$rc, expected an error like [$3], got [$(echo "$out" | paste -sd' ' -)]"; fi
    # Nothing of the migration stays behind: the functions patched before the stop are back.
    val "$1 (rolled back)" "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.admin_get_ride_track(uuid)'::regprocedure;" \
      "1dd58e5e47e1be44060de1312a42d04d" $NEG_DB; }
  negcase "N1 an unknown update_ride_status_v2 aborts (the last step)" \
    "SET ROLE tricigo_owner; DO \$d\$ BEGIN EXECUTE regexp_replace(pg_get_functiondef('public.update_ride_status_v2(uuid, text, double precision, double precision, boolean, boolean)'::regprocedure), 'BEGIN', 'BEGIN PERFORM 1;'); END \$d\$;" \
    "update_ride_status_v2(uuid,text,double precision,double precision,boolean,boolean) has an unknown body"
  negcase "N2 an unknown get_shared_trip_state aborts" \
    "SET ROLE tricigo_owner; DO \$d\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_shared_trip_state(text)'::regprocedure), 'LIMIT 1;', 'LIMIT 1 ;'); END \$d\$;" \
    "get_shared_trip_state(text) has an unknown body"
fi

echo "PASS=$PASS FAIL=$FAIL"; [ "$FAIL" -eq 0 ]
