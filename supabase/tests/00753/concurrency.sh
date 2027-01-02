# S13-S16: sourced by run.sh after functional tests. Two real psql connections hold/wait on the
# ride row. The holder records that the contender is actually blocked before committing.
sql -c "SET ROLE postgres; CREATE TABLE rehearsal.race_result(label text,result jsonb)" >/dev/null
prepare_race() {
  RIDE="$(sql -c "SET ROLE postgres; UPDATE driver_profiles SET is_online=false; SELECT rehearsal.seed()")"
  IFS='|' read -r DRIVER DRIVER_USER PASSENGER < <(sql -c "SELECT r.driver_id,dp.user_id,r.customer_id FROM rides r JOIN driver_profiles dp ON dp.id=r.driver_id WHERE r.id='$RIDE'")
  sql -c 'TRUNCATE rehearsal.race_result' >/dev/null
}
# The first connection sleeps only inside wait_for while it owns the ride lock; start the
# contender once that is observable. Its result is stored separately from the lock barrier.
race() {
  local first="$1" first_user="$2" second="$3" second_user="$4" before="${5:-}"
  cat > "$TMP/first.sql" <<SQL
SET ROLE postgres;
BEGIN;
SELECT id FROM rides WHERE id='$RIDE' FOR UPDATE;
SET LOCAL request.jwt.claim.sub='$first_user';
$before
INSERT INTO rehearsal.race_result VALUES('first',$first);
INSERT INTO rehearsal.race_result VALUES('barrier',jsonb_build_object('blocked',rehearsal.wait_for('tg65_second','Lock')));
COMMIT;
SQL
  cat > "$TMP/second.sql" <<SQL
SET ROLE postgres;
BEGIN;
SET LOCAL request.jwt.claim.sub='$second_user';
INSERT INTO rehearsal.race_result VALUES('second',$second);
COMMIT;
SQL
  PGAPPNAME=tg65_first "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 -f "$TMP/first.sql" >"$TMP/first.out" 2>&1 &
  local first_pid=$!
  if [ "$(sql -c "SELECT rehearsal.wait_for('tg65_first','PgSleep')")" != t ]; then
    wait "$first_pid" || true; cat "$TMP/first.out"; fail 'holder never reached its lock barrier'
  fi
  PGAPPNAME=tg65_second "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 -f "$TMP/second.sql" >"$TMP/second.out" 2>&1 &
  local second_pid=$!
  wait "$first_pid" || { cat "$TMP/first.out"; fail 'first race connection'; }
  wait "$second_pid" || { cat "$TMP/second.out"; fail 'second race connection'; }
  [ "$(sql -c "SELECT result->>'blocked' FROM rehearsal.race_result WHERE label='barrier'")" = true ] || fail 'contender was never blocked on a real lock'
}
assert_race() {
  local test="$1" expected_error="$2" expected_state="$3" consequences="$4"
  [ "$(sql -c "SELECT count(*) FROM rehearsal.race_result WHERE result->>'success'='true'")" = 1 ] || fail "$test must have exactly one success"
  [ "$(sql -c "SELECT result->>'error' FROM rehearsal.race_result WHERE label='second'")" = "$expected_error" ] || fail "$test loser error"
  [ "$(sql -c "SELECT status FROM rides WHERE id='$RIDE'")" = "$expected_state" ] || fail "$test final status"
  [ "$(sql -c "SELECT count(*) FROM ride_driver_exclusions WHERE ride_id='$RIDE'")" = "$consequences" ] || fail "$test exclusions"
  [ "$(sql -c "SELECT count(*) FROM driver_cancellations WHERE ride_id='$RIDE'")" = "$consequences" ] || fail "$test TG64 records"
  [ "$(sql -c "SELECT count(*) FROM rehearsal.push WHERE body->'data'->>'ride_id'='$RIDE' AND body->'data'->>'reason'='driver_canceled_redispatch'")" = "$consequences" ] || fail "$test TG65 pushes"
  pass "$test (observed row-lock contention)"
}
for wrapper in direct wrapper; do
  prepare_race
  driver="public.cancel_ride('$RIDE','too_far')"
  [ "$wrapper" = direct ] || driver="public.driver_cancel_ride('$RIDE','too_far')"
  passenger="public.cancel_ride('$RIDE','changed_plans','accepted'::public.ride_status,'$DRIVER'::uuid,NULL::timestamptz)"
  race "$passenger" "$PASSENGER" "$driver" "$DRIVER_USER"
  assert_race "S13 passenger first / $wrapper" ride_already_closed canceled 0

  prepare_race
  driver="public.cancel_ride('$RIDE','too_far')"
  [ "$wrapper" = direct ] || driver="public.driver_cancel_ride('$RIDE','too_far')"
  passenger="public.cancel_ride('$RIDE','changed_plans','accepted'::public.ride_status,'$DRIVER'::uuid,NULL::timestamptz)"
  race "$driver" "$DRIVER_USER" "$passenger" "$PASSENGER"
  assert_race "S14 driver first / $wrapper" ride_cancel_version_changed searching 1

  prepare_race
  driver="public.cancel_ride('$RIDE','too_far')"
  [ "$wrapper" = direct ] || driver="public.driver_cancel_ride('$RIDE','too_far')"
  race "$driver" "$DRIVER_USER" "$driver" "$DRIVER_USER"
  assert_race "S15 simultaneous driver cancellations / $wrapper" unauthorized searching 1

done

prepare_race
# Force a stale offer even though A is currently assigned: accept must still check exclusion
# after its ride lock when the cancellation commits.
sql -c "SET ROLE postgres; UPDATE ride_offers SET status='pending',expires_at=now()+interval '1 minute' WHERE ride_id='$RIDE' AND driver_profile_id='$DRIVER'" >/dev/null
race "public.cancel_ride('$RIDE','too_far')" "$DRIVER_USER" "public.accept_ride_v2('$RIDE','$DRIVER')" "$DRIVER_USER"
assert_race 'S16 cancel before stale accept' offer_not_found_or_expired searching 1

prepare_race
sql -c "SET ROLE postgres; UPDATE rides SET status='searching',driver_id=NULL WHERE id='$RIDE';
 INSERT INTO dead_driver_releases(ride_id,driver_profile_id,accepted_at) VALUES('$RIDE','$DRIVER',now()-interval '180 seconds')" >/dev/null
# The committed row starts searching, so reclaim selects its release and passes the active-ride
# check. The holder has reassigned A in its uncommitted transaction and cancels only once reclaim
# is waiting on the ride. This proves the post-lock check, independently of release cleanup.
before="UPDATE rides SET status='accepted',driver_id='$DRIVER',accepted_at=now()-interval '180 seconds' WHERE id='$RIDE';
INSERT INTO rehearsal.race_result VALUES('selected_before_cancel',jsonb_build_object('blocked',rehearsal.wait_for('tg65_second','Lock')));"
# race() normally mutates before its barrier; this one needs a barrier BEFORE cancel as well.
race "public.cancel_ride('$RIDE','too_far')" "$DRIVER_USER" "jsonb_build_object('reclaimed',public._reclaim_released_ride('$DRIVER'))" "$DRIVER_USER" "$before"
[ "$(sql -c "SELECT result->>'blocked' FROM rehearsal.race_result WHERE label='selected_before_cancel'")" = true ] || fail 'S16 reclaim did not select before cancellation'
[ "$(sql -c "SELECT result->>'reclaimed' IS NULL FROM rehearsal.race_result WHERE label='second'")" = t ] || fail 'S16 reclaim restored an excluded driver'
[ "$(sql -c "SELECT status='searching' AND driver_id IS NULL FROM rides WHERE id='$RIDE'")" = t ] || fail 'S16 reclaim changed the ride'
pass 'S16 selected-before-cancel reclaim refused under the ride lock'

for order in accept_first passenger_first; do
  prepare_race
  IFS='|' read -r OTHER_DRIVER OTHER_USER < <(sql -c "SELECT dp.id,dp.user_id FROM driver_profiles dp JOIN ride_offers o ON o.driver_profile_id=dp.id WHERE o.ride_id='$RIDE' AND o.status='superseded'")
  sql -c "SET ROLE postgres; UPDATE rides SET status='searching',driver_id=NULL WHERE id='$RIDE';
    UPDATE driver_profiles SET is_online=true WHERE id='$OTHER_DRIVER';
    UPDATE ride_offers SET status='pending',expires_at=now()+interval '1 minute' WHERE ride_id='$RIDE' AND driver_profile_id='$OTHER_DRIVER'" >/dev/null
  passenger="public.cancel_ride('$RIDE','changed_plans','searching'::public.ride_status,NULL::uuid,NULL::timestamptz)"
  accept="public.accept_ride_v2('$RIDE','$OTHER_DRIVER')"
  if [ "$order" = accept_first ]; then
    race "$accept" "$OTHER_USER" "$passenger" "$PASSENGER"
    assert_race 'S16 B accepts before passenger cancel' ride_cancel_version_changed accepted 0
    [ "$(sql -c "SELECT driver_id='$OTHER_DRIVER'::uuid FROM rides WHERE id='$RIDE'")" = t ] || fail 'S16 accepted assignment changed'
  else
    race "$passenger" "$PASSENGER" "$accept" "$OTHER_USER"
    assert_race 'S16 passenger cancels before B accepts' ride_already_taken canceled 0
  fi
done

prepare_race
sql -c "SET ROLE postgres; UPDATE rides SET status='searching',driver_id=NULL WHERE id='$RIDE';
 INSERT INTO dead_driver_releases(ride_id,driver_profile_id,accepted_at) VALUES('$RIDE','$DRIVER',now()-interval '180 seconds')" >/dev/null
race "jsonb_build_object('reclaimed',public._reclaim_released_ride('$DRIVER'))" "$DRIVER_USER" "public.cancel_ride('$RIDE','too_far')" "$DRIVER_USER"
[ "$(sql -c "SELECT result->>'reclaimed' FROM rehearsal.race_result WHERE label='first'")" = "$RIDE" ] || fail 'S16 reclaim-first recovery failed'
[ "$(sql -c "SELECT result->>'redispatched' FROM rehearsal.race_result WHERE label='second'")" = true ] || fail 'S16 cancellation after reclaim failed'
[ "$(sql -c "SELECT count(*) FROM ride_driver_exclusions WHERE ride_id='$RIDE'")" = 1 ] || fail 'S16 duplicate/missing exclusion after reclaim'
[ "$(sql -c "SELECT count(*) FROM driver_cancellations WHERE ride_id='$RIDE'")" = 1 ] || fail 'S16 duplicate/missing record after reclaim'
pass 'S16 reclaim-first then cancellation serialize correctly'
