#!/usr/bin/env bash
# Rehearsal of migration 00795 (TG-353, a ride with stops keeps the trip length it was booked with).
# Postgres 16+ with PostGIS. scaffold.sql has the live bodies of the stops' recalc; durations.psv and haversine.psv
# have what calculateTripDuration and haversineDistance give (packages/utils/src/__tests__/tripDurationSql.test.ts
# checks the same file against the TypeScript).
#   supabase/tests/00795/run.sh none                                         -> must FAIL (exit 1)
#   supabase/tests/00795/run.sh supabase/migrations/00795_stop_trip_length.sql -> must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# Run tests.sql. psql exits 3 when a statement of it raised an error (ON_ERROR_STOP): that is a
# result, and run_tests returns 3. Any other failure (2: the connection was lost; 1: psql could not
# run the file) means the rehearsal could not run, so it stops the script with exit 2 and the
# message on stderr: exit 1 with a FAIL line is what CI takes as the expected RED. Call it
# directly, never inside $( ), where exit only leaves the subshell.
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }
db -c "CREATE TABLE rehearsal.durations (slug text NOT NULL, distance_m double precision NOT NULL, seconds integer NOT NULL)" >/dev/null \
  && db -c "\\copy rehearsal.durations FROM '$DIR/durations.psv' WITH (FORMAT csv, DELIMITER '|')" >/dev/null \
  || { echo "could not load durations.psv"; exit 2; }
db -c "CREATE TABLE rehearsal.haversine (lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision, meters double precision)" >/dev/null \
  && db -c "\\copy rehearsal.haversine FROM '$DIR/haversine.psv' WITH (FORMAT csv, DELIMITER '|')" >/dev/null \
  || { echo "could not load haversine.psv"; exit 2; }

if [ "$MIG" != none ]; then
  # 1st pass in one transaction (as a migration runs), 2nd to prove it is idempotent. As postgres,
  # the scaffold's owner, which is not a superuser (as in production).
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

# Concurrency (cross-review, extra round 3, B3): session B commits a stop while session A's recalc
# of the same ride is running. To make that happen every time, the recalc is given a 2 s sleep
# right after it reads the detour, only when the session sets x.sleep (after the tests, so nothing
# else sees it). Without the ride lock at the top of the recalc, A then reads the line through B's
# stop with its own detour and stores a base that a later stop doubles (30947 m against 21602 m).
db -c "DO \$x\$ DECLARE d text; BEGIN
         SELECT pg_get_functiondef('public.recalc_ride_estimate_with_waypoints(uuid)'::regprocedure) INTO d;
         IF position('IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF;' IN d) = 0 THEN
           RAISE EXCEPTION 'the recalc has no anchor for the sleep';
         END IF;
         EXECUTE replace(d, 'IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF;',
           'IF v_path_road_m IS NULL OR v_path_road_m < 100 THEN RETURN; END IF; IF current_setting(''x.sleep'', true) = ''1'' THEN PERFORM pg_sleep(2); END IF;');
       END \$x\$;" >/dev/null || { echo "could not instrument the recalc"; exit 2; }
RIDE_FIELDS="status, service_type, pickup_location, dropoff_location, estimated_distance_m, estimated_duration_s, estimated_fare_cup, estimated_fare_trc"
for r in e0000000-0000-4000-8000-0000000000c1 e0000000-0000-4000-8000-0000000000c2; do
  db -c "INSERT INTO public.rides (id, $RIDE_FIELDS) VALUES ('$r', 'in_progress', 'moto_standard', 'POINT(-82.38 23.10)', 'POINT(-82.38 23.11)', 1446, 273, 1500, 1500);
         INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, distance_m, duration_s, subtotal, total) VALUES ('$r', 'estimate', 1446, 273, 1500, 1500);" >/dev/null \
    || { echo "could not seed the concurrency rides"; exit 2; }
done
stop_sql(){ printf "INSERT INTO public.ride_waypoints (ride_id, sort_order, location, address) VALUES ('%s', %s, 'POINT(-82.38 %s)', 'Parada');" "$1" "$2" "$3"; }
SER=e0000000-0000-4000-8000-0000000000c1; CON=e0000000-0000-4000-8000-0000000000c2
for st in "0 23.115" "1 23.16" "2 23.09"; do db -c "$(stop_sql $SER $st)" >/dev/null || { echo "serial stops failed"; exit 2; }; done
( db -c "SET x.sleep = '1'; $(stop_sql $CON 0 23.115)" >/dev/null ) &
A_PID=$!
sleep 0.5
db -c "$(stop_sql $CON 1 23.16)" >/dev/null || { echo "concurrent stop failed"; exit 2; }
wait "$A_PID" || { echo "the first concurrent session failed"; exit 2; }
db -c "$(stop_sql $CON 2 23.09)" >/dev/null || { echo "third stop failed"; exit 2; }
n=$(db -c "SELECT (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$CON') || '|' || (SELECT count(*) FROM public.ride_waypoints WHERE ride_id = '$SER')") \
  || { echo "could not count the concurrency stops"; exit 2; }
[ "${n//$'\r'/}" = "3|3" ] || { echo "the concurrency rides do not have their three stops: $n"; exit 2; }
db -c "INSERT INTO rehearsal._t_fail
  SELECT 'K1 a stop committed during another recalc of the ride ends like the stops written one after the other',
         format('concurrent %s, serial %s', k.v, s.v)
  FROM (SELECT r.estimated_distance_m || '|' || r.estimated_duration_s || '|' || r.estimated_fare_cup || '|' || coalesce(to_jsonb(p)->>'pre_waypoints_distance_m', '') AS v
          FROM public.rides r JOIN public.ride_pricing_snapshots p ON p.ride_id = r.id WHERE r.id = '$CON') k,
       (SELECT r.estimated_distance_m || '|' || r.estimated_duration_s || '|' || r.estimated_fare_cup || '|' || coalesce(to_jsonb(p)->>'pre_waypoints_distance_m', '') AS v
          FROM public.rides r JOIN public.ride_pricing_snapshots p ON p.ride_id = r.id WHERE r.id = '$SER') s
  WHERE k.v IS DISTINCT FROM s.v" >/dev/null || { echo "could not compare the concurrency rides"; exit 2; }
# No pipe here: a failed read must stop the script, never look like "no failures".
fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
