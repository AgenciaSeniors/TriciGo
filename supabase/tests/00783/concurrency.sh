# Sourced by run.sh. Exercise both serial orders and prove a real lock wait, not a sleep race.
race() {
  local first="$1" second="$2" r q first_sql second_sql pid ready=f rc=0
  r=$(db -c "SELECT rehearsal.seed()") || exit 2
  q=$(db -c "SET request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';
             SELECT rehearsal.tap('$r',260)->>'request_id'") || exit 2
  db -c "SELECT rehearsal.age_request('$r',61)" >/dev/null || exit 2
  for side in first second; do
    case "${!side}" in
      yes|no)
        action="SELECT rehearsal.actor(3); SELECT rider_respond_driver_arrival('$r','$q',('${!side}'='yes'));" ;;
      manual)
        action="SELECT rehearsal.actor(1); SELECT rehearsal.manual('$r','$q');" ;;
      cancel)
        action="UPDATE rides SET status='canceled' WHERE id='$r' AND status='in_progress';" ;;
    esac
    if [ "$side" = first ]; then first_sql="$action"; else second_sql="$action"; fi
  done
  PGAPPNAME=tg160_holder db -c "BEGIN;
    SELECT id FROM rides WHERE id='$r' FOR UPDATE;
    $first_sql
    DO \$wait\$ BEGIN
      FOR i IN 1..500 LOOP
        PERFORM pg_stat_clear_snapshot();
        IF EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database()
          AND application_name='tg160_waiter' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) THEN
          RETURN;
        END IF;
        PERFORM pg_sleep(0.02);
      END LOOP;
      RAISE EXCEPTION 'contender did not wait for the ride lock';
    END \$wait\$;
    COMMIT;" >/dev/null &
  pid=$!
  for i in {1..100}; do
    ready=$(db -c "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE datname=current_database()
      AND application_name='tg160_holder' AND wait_event='PgSleep')") || exit 2
    [ "$ready" = t ] && break
    sleep 0.02
  done
  PGAPPNAME=tg160_waiter db -c "$second_sql" >/dev/null || rc=$?
  wait "$pid" || rc=$?
  case "$rc" in
    0) ;;
    3) echo "FAIL $first / $second SQL or lock barrier"; exit 1 ;;
    *) echo "race infrastructure failed" >&2; exit 2 ;;
  esac
  db -c "SELECT rehearsal.check_result('race $first / $second',
    (SELECT CASE '$first'
       WHEN 'manual' THEN status='arrived_at_destination'
       WHEN 'cancel' THEN status='canceled' AND gps_override_request_id IS NULL
       WHEN 'yes' THEN status='in_progress' AND gps_override_confirmed_at IS NOT NULL
       ELSE status='in_progress' AND gps_override_rejection_id IS NOT NULL END
     AND completed_at IS NULL AND final_fare_cup IS NULL AND payment_status='pending'
     AND (SELECT count(*) FROM validation_events WHERE ride_id='$r')=CASE WHEN '$first'='manual' THEN 1 ELSE 0 END
     AND NOT EXISTS (SELECT FROM ledger_entries WHERE ride_id='$r')
     FROM rides WHERE id='$r'))" >/dev/null || exit 2
}
for other in yes no cancel; do
  race "$other" manual
  race manual "$other"
done
race manual manual
