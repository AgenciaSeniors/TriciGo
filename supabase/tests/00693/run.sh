#!/usr/bin/env bash
# Rehearsal runner for migration 00693 (local Postgres 16 + PostGIS).
#   supabase/tests/00693/run.sh none                                              -> RED
#   supabase/tests/00693/run.sh supabase/migrations/00693_driver_finish_ride.sql  -> GREEN (+ x2, CRLF, negatives)
# Base: the 00660 chain (00659 scaffold + migration, 00660 scaffold-extra + migration), then scaffold-extra.sql.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB=pr693
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
PASS=0; FAIL=0
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | paste -sd';' -; }
val(){ local r; r=$(run "${4:-$DB}" "$2"); if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
err(){ local r; r=$(run "${4:-$DB}" "$2"); if echo "$r" | grep -q "$3"; then ok "$1"; else ko "$1" "expected an error like [$3], got [$r]"; fi; }

RIDER=a0000000-0000-4000-8000-000000000001
DIEGO=d0000000-0000-4000-8000-000000000001
ANA=d0000000-0000-4000-8000-000000000002
DP_DIEGO=dd000000-0000-4000-8000-000000000001
DP_ANA=dd000000-0000-4000-8000-000000000002
R=33333333-0000-4000-8000-000000000001
PT_A="ST_SetSRID(ST_MakePoint(-82.3666,23.1357),4326)::geography"   # pickup (Capitolio)
PT_B="ST_SetSRID(ST_MakePoint(-82.3816,23.1418),4326)::geography"   # dropoff (Hotel Nacional)
PT_NEAR_A="ST_SetSRID(ST_MakePoint(-82.3670,23.1358),4326)::geography"  # ~40 m from the pickup
PT_NEAR_B="ST_SetSRID(ST_MakePoint(-82.3813,23.1418),4326)::geography"  # ~30 m from the dropoff
PT_MID="ST_SetSRID(ST_MakePoint(-82.3740,23.1390),4326)::geography"     # far from both

# A ride for one test: RIDE <status> <payment_method> [extra SET list]
RIDE(){ echo "INSERT INTO public.rides (id, customer_id, driver_id, status, payment_method, pickup_location, dropoff_location, accepted_at)
  VALUES ('$R', '$RIDER', '$DP_DIEGO', '$1', '$2', $PT_A, $PT_B, now() - interval '40 minutes');
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, total) VALUES ('$R', 'estimate', 3000);
  ${3:+UPDATE public.rides SET $3 WHERE id = '$R';}"; }
PT(){ echo "INSERT INTO public.ride_location_events (ride_id, driver_id, location, recorded_at) VALUES ('$R', '$2', $1, now() - interval '$3 minutes');"; }
TRIP="$(PT "$PT_NEAR_A" $DP_DIEGO 30) $(PT "$PT_MID" $DP_DIEGO 20) $(PT "$PT_NEAR_B" $DP_DIEGO 10)"
# BEGIN; <setup as owner>; act as <uid>; <sql>; ROLLBACK
case_(){ printf "BEGIN; %s SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated; %s ROLLBACK;" "$1" "$2" "$3"; }
FIN(){ echo "SELECT public.driver_finish_ride('$R', '$1'${2:+, $2})"; }
# The call without printing its answer.
QUIET(){ echo "SELECT 1 WHERE ($(FIN $1 ${2:-})) IS NULL;"; }

fresh(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/00659/scaffold.sql" >/dev/null 2>&1 || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$ROOT/supabase/migrations/00659_ride_trail_guards.sql" >/dev/null 2>&1 || return 1
  (cd "$ROOT/supabase/tests/00660" && $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f scaffold-extra.sql >/dev/null 2>&1) || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$ROOT/supabase/migrations/00660_stuck_ride_support.sql" >/dev/null 2>&1 || return 1
  (cd "$DIR" && $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f scaffold-extra.sql >/dev/null 2>&1) || return 1
  $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "
  INSERT INTO public.users (id, role, full_name, phone) VALUES
    ('$RIDER','customer','Rider','+5355550001'), ('$DIEGO','driver','Diego','+5355550002'), ('$ANA','driver','Ana','+5355550003');
  INSERT INTO public.driver_profiles (id, user_id, is_online, last_heartbeat_at) VALUES
    ('$DP_DIEGO','$DIEGO', true, now()), ('$DP_ANA','$ANA', true, now());" >/dev/null 2>&1 || return 1; }

apply(){ $BIN/psql $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1 | tr -d '\r' | grep -v '^$'; return ${PIPESTATUS[0]}; }

fresh $DB || { echo "scaffold failed"; exit 1; }
LIVE_MD5=$(sed -n "s/^-- live \([a-z_]*\): md5 \([0-9a-f]*\)$/('\1','\2')/p" "$DIR/live-bodies.sql" | paste -sd, -)
val "S1 the live bodies load with their prod md5" \
  "SELECT count(*) FILTER (WHERE md5(p.prosrc) = v.m) || '/' || count(*) FROM (VALUES $LIVE_MD5) v(n, m)
   LEFT JOIN pg_proc p ON p.proname = v.n AND p.pronamespace = 'public'::regnamespace;" "3/3"
val "S2 notify_ride_status_change is prod's" \
  "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_ride_status_change';" "b99d013d5585771cfd2be51788ae1fa4"

if [ "$MIG" != "none" ]; then
  apply $DB "$MIG" >/dev/null || { echo "migration failed"; exit 1; }
  apply $DB "$MIG" >/dev/null || { echo "migration NOT idempotent"; exit 1; }
fi

echo "== cash ride =="
val "C1 a cash ride with the whole trail is completed by its driver" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "SELECT ($(FIN accepted))->>'status';")" "completed"
val "C2 it is marked driver_trail, charged once, at the agreed price" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT finished_via || '|' || final_fare_cup || '|' || (SELECT count(*) FROM public.complete_calls WHERE ride_id = '$R') FROM public.rides WHERE id = '$R';")" "driver_trail|3000|1"
val "C3 the walk sends no push for the steps it skips, and the usual completed pushes (passenger, driver)" \
  "$(case_ "$(RIDE accepted cash) $TRIP DELETE FROM net.calls;" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT count(*) FILTER (WHERE body->'data'->>'status' <> 'completed')
     || '|' || count(*) FILTER (WHERE body->'data'->>'status' = 'completed' AND body->>'user_id' = '$RIDER')
     || '|' || count(*) FILTER (WHERE body->'data'->>'status' = 'completed' AND body->>'user_id' = '$DIEGO')
     || '|' || count(*)
   FROM net.calls WHERE url LIKE '%send-push%';")" "0|1|1|2"
val "C4 and no SMS for the arrival it skips" \
  "$(case_ "$(RIDE accepted cash) $TRIP DELETE FROM net.calls;" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT count(*) FROM net.calls WHERE url LIKE '%send-sms%' AND body::text LIKE '%llego al punto de recogida%';")" "0"
val "C5 a wait the driver did not mark is not charged (arrival = start)" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT driver_arrived_at = pickup_at FROM public.rides WHERE id = '$R';")" "t"
val "C6 a wait the driver marked keeps its arrival" \
  "$(case_ "$(RIDE arrived_at_pickup cash "driver_arrived_at = now() - interval '25 minutes'") $(PT "$PT_NEAR_A" $DP_DIEGO 26) $(PT "$PT_MID" $DP_DIEGO 20) $(PT "$PT_NEAR_B" $DP_DIEGO 10)" $DIEGO "$(QUIET arrived_at_pickup) RESET ROLE;
   SELECT driver_arrived_at = now() - interval '25 minutes' AND pickup_at > driver_arrived_at FROM public.rides WHERE id = '$R';")" "t"
val "C7 from in_progress only the destination point is needed" \
  "$(case_ "$(RIDE in_progress cash "driver_arrived_at = now() - interval '30 minutes', pickup_at = now() - interval '28 minutes'") $(PT "$PT_NEAR_B" $DP_DIEGO 5)" $DIEGO "SELECT ($(FIN in_progress))->>'status';")" "completed"

echo "== refusals =="
val "R1 no point near the pickup" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_MID" $DP_DIEGO 20) $(PT "$PT_NEAR_B" $DP_DIEGO 10)" $DIEGO "SELECT ($(FIN accepted))->>'reason';")" "no_pickup_point"
val "R2 the destination point before the pickup point does not count" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_NEAR_B" $DP_DIEGO 30) $(PT "$PT_NEAR_A" $DP_DIEGO 10)" $DIEGO "SELECT ($(FIN accepted))->>'reason';")" "no_dropoff_point"
val "R3 points of another driver do not count" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_NEAR_A" $DP_ANA 30) $(PT "$PT_NEAR_B" $DP_ANA 10)" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "no_trail_proof"
val "R4 another driver cannot finish it" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $ANA "SELECT ($(FIN accepted))->>'error';")" "not_your_ride"
val "R5 a stale status is refused" \
  "$(case_ "$(RIDE driver_en_route cash) $TRIP" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "ride_changed"
val "R6 not a cargo ride" \
  "$(case_ "$(RIDE accepted cash "ride_mode = 'cargo'") $TRIP" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "cargo_not_supported"
val "R7 not a split ride with an accepted invitee" \
  "$(case_ "$(RIDE accepted cash "is_split = true") $TRIP INSERT INTO public.ride_splits (ride_id, user_id, accepted_at) VALUES ('$R', '$ANA', now());" $DIEGO "SELECT ($(FIN accepted))->>'error';")" "split_not_supported"
val "R8 every refusal is logged" \
  "$(case_ "$(RIDE accepted cash) $(PT "$PT_MID" $DP_DIEGO 20)" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT outcome FROM public.rpc_attempt_log WHERE rpc_name = 'driver_finish_ride' AND target_id = '$R';")" "no_trail_proof"

echo "== wallet ride =="
val "W1 the first call asks the passenger and pushes to them" \
  "$(case_ "$(RIDE accepted tricicoin) $TRIP DELETE FROM net.calls;" $DIEGO "SELECT ($(FIN accepted))->>'status'; RESET ROLE;
   SELECT (SELECT finish_requested_at IS NOT NULL FROM public.rides WHERE id = '$R') || '|' || (SELECT count(*) FROM net.calls WHERE url LIKE 'driver-finish-request%');")" "awaiting_rider;true|1"
val "W2 the passenger confirms, the next call charges it" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', true)->>'status';
   SET LOCAL request.jwt.claim.sub = '$DIEGO'; SELECT ($(FIN accepted))->>'finished_via';")" "confirmed;driver_trail_rider_confirmed"
val "W3 the passenger says no" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', false)->>'status';
   SET LOCAL request.jwt.claim.sub = '$DIEGO'; SELECT ($(FIN accepted))->>'error';")" "rejected;rider_rejected"
val "W4 cash before 60 s is too soon" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'error';")" "too_soon"
val "W5 cash after 60 s closes it as a cash ride" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '2 minutes'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'status'; RESET ROLE;
   SELECT payment_method || '|' || finished_via FROM public.rides WHERE id = '$R';")" "completed;cash|driver_trail_cash_fallback"
val "W6 a company ride never falls back to cash" \
  "$(case_ "$(RIDE accepted cash "corporate_account_id = gen_random_uuid(), finish_requested_at = now() - interval '2 minutes'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'error';")" "needs_rider"
val "W7 only the passenger answers" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now()") $TRIP" $ANA "SELECT public.rider_respond_ride_finish('$R', true)->>'error';")" "not_your_ride"
val "W8 no answer without a request" \
  "$(case_ "$(RIDE accepted tricicoin) $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', true)->>'error';")" "no_request"

echo "== payment_method stays locked =="
err "P1 a driver still cannot change payment_method directly" \
  "$(case_ "$(RIDE accepted tricicoin)" $DIEGO "UPDATE public.rides SET payment_method = 'cash' WHERE id = '$R';")" "cannot modify payment_method"
err "P2 the flag allows only tricicoin or mixed to cash" \
  "$(case_ "$(RIDE accepted cash)" $DIEGO "SELECT set_config('app.ride_payment_to_cash', '1', true); UPDATE public.rides SET payment_method = 'tricicoin' WHERE id = '$R';")" "cannot modify payment_method"

echo "== permissions =="
val "G1 anon cannot run the RPCs, clients cannot run the helpers" \
  "SELECT has_function_privilege('anon', 'public.driver_finish_ride(uuid, text, boolean)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.rider_respond_ride_finish(uuid, boolean)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public._ride_trail_finish_proof(uuid)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public._driver_finish_log(uuid, uuid, jsonb)', 'EXECUTE');" "f"

if [ "$MIG" != "none" ]; then
  echo "== a copy with Windows line ends applies the same =="
  CRLF_DB=pr693crlf; fresh $CRLF_DB || { echo "scaffold failed"; exit 1; }
  sed 's/$/\r/' "$MIG" > "$DIR/.crlf.sql"; apply $CRLF_DB "$DIR/.crlf.sql" >/dev/null && ok "X1 CRLF copy applies" || ko "X1 CRLF copy applies" "failed"
  rm -f "$DIR/.crlf.sql"
  val "X2 and leaves the same bodies" \
    "SELECT string_agg(proname || ':' || md5(prosrc), ' ' ORDER BY proname) FROM pg_proc WHERE proname IN ('enforce_ride_update_columns','notify_ride_status_change','notify_ride_status_sms');" \
    "enforce_ride_update_columns:5abe685b5af555628d0747d09569b2dd notify_ride_status_change:2674ba13c59fcb5ee94c8957573a08d6 notify_ride_status_sms:75e29af9875520ba386f7a50058c55f5" $CRLF_DB
  echo "== a live body the migration does not know stops it =="
  NEG_DB=pr693neg; fresh $NEG_DB || { echo "scaffold failed"; exit 1; }
  run $NEG_DB "CREATE OR REPLACE FUNCTION public.notify_ride_status_sms() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$;" >/dev/null
  if apply $NEG_DB "$MIG" >/dev/null 2>&1; then ko "N1 unknown body aborts" "it applied"; else ok "N1 unknown body aborts"; fi
fi

echo "PASS=$PASS FAIL=$FAIL"; [ "$FAIL" -eq 0 ]
