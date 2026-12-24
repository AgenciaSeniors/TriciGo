# Sourced by run.sh after tests.sql, which leaves the helpers of the schema rehearsal. Real sessions
# change the stops of one ride at the same time. A session keeps its transaction open until Postgres
# says that the other one waits for it (pg_blocking_pids), so no result depends on timing.
# What each session answers is compared whole: a fare recalc that fails is only a WARNING, and it
# shows there.
RIDER=a0000000-0000-4000-8000-0000000000a1
DRIVER=d0000000-0000-4000-8000-0000000000d4
OUT="$(mktemp -d)" || { echo "could not create a folder"; exit 2; }
trap 'rm -rf "$OUT"' EXIT

# SQL, true when session $1 waits for session $2.
waits() {
  echo "EXISTS (SELECT FROM pg_stat_activity w JOIN pg_stat_activity h ON h.pid = ANY (pg_blocking_pids(w.pid))
    WHERE w.datname = current_database() AND h.datname = w.datname AND w.application_name = '$1' AND h.application_name = '$2')"
}
# A DO block that keeps the transaction open until session $1 waits for session $2.
until_waits() {
  echo "DO \$w\$ BEGIN
    FOR i IN 1..500 LOOP
      PERFORM pg_stat_clear_snapshot();
      IF $(waits "$1" "$2") THEN RETURN; END IF;
      PERFORM pg_sleep(0.02);
    END LOOP;
    RAISE EXCEPTION '$1 did not wait for $2';
  END \$w\$"
}
# The same wait from here, for a condition in SQL.
until_true() {
  local i got
  for i in {1..250}; do
    got=$(db -c "SELECT $1") || { echo "could not read the sessions" >&2; exit 2; }
    [ "${got//$'\r'/}" = t ] && return
    sleep 0.02
  done
  echo "the sessions did not reach: $1" >&2; exit 2
}
until_open() { until_true "EXISTS (SELECT FROM pg_stat_activity WHERE datname = current_database() AND application_name = '$1' AND wait_event = 'PgSleep')"; }
# One transaction, as session $1. Its answer goes to $OUT/$1.
session() { PGAPPNAME="$1" db -1 -c "$2" > "$OUT/$1" 2>&1; }

same() { db -c "SELECT rehearsal.same('$1', \$g\$$2\$g\$, '$3')" >/dev/null || { echo "could not record $1" >&2; exit 2; }; }
answered() { same "$1" "$(tr -d '\r' < "$OUT/$2" | tr '\n' ' ')" "$3 "; }
seed() { R=$(db -c "SELECT rehearsal.seed($1)") || { echo "could not seed a ride" >&2; exit 2; }; R=${R//$'\r'/}; }
after() { local s; s=$(db -c "SELECT rehearsal.state('$R')") || { echo "could not read the ride" >&2; exit 2; }; same "$1: after both" "${s//$'\r'/}" "$2"; }
add() { echo "SELECT rehearsal.act('$RIDER', rehearsal.add_sql('$R'))"; }

# pair <name> <first> <second> <answer of the first> <answer of the second> <the ride after both>
pair() {
  local pid
  session stop_first "$2" & pid=$!
  until_open stop_first
  session stop_second "$3"
  wait "$pid"
  answered "$1: the first" stop_first "$4"
  answered "$1: the second" stop_second "$5"
  after "$1" "$6"
}
HOLD="$(until_waits stop_second stop_first)"

seed 2
pair 'C1 two stops at once on a ride with 2' "$(add); $HOLD" "$(add)" 'ok 1' waypoint_limit '3 stops, ride 2300, snapshot 2300'

seed 0
pair 'C2 two stops at once on a ride with none, both charged' "$(add); $HOLD" "$(add)" 'ok 1' 'ok 1' '2 stops, ride 2200, snapshot 2200'

# The driver's arrival and the rider's new stop both need the ride and its snapshot. A third session
# holds the snapshot until both wait. This one holds without the migration too: it is a deadlock
# when the guard locks the ride only on the insert.
seed 1
session stop_third "SELECT 1 FROM ride_pricing_snapshots WHERE ride_id = '$R' FOR UPDATE; $HOLD" & P3=$!
until_open stop_third
session stop_first "SELECT rehearsal.act('$DRIVER', 'UPDATE public.ride_waypoints SET arrived_at = now() WHERE ride_id = ''$R''')" & P1=$!
until_true "$(waits stop_first stop_third)"
session stop_second "$(add)"
wait "$P3" "$P1"
answered 'C3 a stop while the driver arrives at another: the snapshot was held' stop_third 1
answered 'C3 a stop while the driver arrives at another: the driver' stop_first 'ok 1'
answered 'C3 a stop while the driver arrives at another: the rider' stop_second 'ok 1'
after 'C3 a stop while the driver arrives at another' '2 stops, ride 2200, snapshot 2200'

# raise_ride_fare (00708) locks the ride and then writes the snapshot and the ride: those three
# statements, without its rules. This one holds without the migration too.
seed 0
pair 'C4 a stop while the fare is raised' "SELECT 1 FROM rides WHERE id = '$R' FOR UPDATE; $HOLD;
    UPDATE ride_pricing_snapshots SET subtotal = total + 500, total = total + 500 WHERE ride_id = '$R';
    UPDATE rides SET estimated_fare_cup = estimated_fare_cup + 500, fare_raise_cup = 500 WHERE id = '$R'" \
  "$(add)" 1 'ok 1' '1 stops, ride 2600, snapshot 2600'

seed 1
pair 'C5 a stop while the ride is canceled' "UPDATE rides SET status = 'canceled' WHERE id = '$R' RETURNING 'canceled'; $HOLD" \
  "$(add)" canceled waypoint_locked '1 stops, ride 2100, snapshot 2100'
