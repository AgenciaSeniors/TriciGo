#!/usr/bin/env bash
# Rehearsal runner for migration 00697 (local Postgres 16 + PostGIS).
#   supabase/tests/00697/run.sh none                                              -> RED
#   supabase/tests/00697/run.sh supabase/migrations/00697_driver_finish_ride.sql  -> GREEN (+ x2, CRLF, negatives)
# Base: the 00660 chain (00659 scaffold + migration, 00660 scaffold-extra + migration), then scaffold-extra.sql.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB=pr697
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
# The ride changes hands as in prod: released (no driver, searching), then accepted by Ana.
HANDOVER="UPDATE public.rides SET driver_id = NULL, status = 'searching' WHERE id = '$R';
  UPDATE public.rides SET driver_id = '$DP_ANA', status = 'accepted', accepted_at = now() - interval '12 minutes' WHERE id = '$R';"
TRIP_ANA="$(PT "$PT_NEAR_A" $DP_ANA 9) $(PT "$PT_MID" $DP_ANA 7) $(PT "$PT_NEAR_B" $DP_ANA 5)"
# A fresh request for whoever drives now: its time, the old answers gone, one push to the passenger.
FRESH_REQUEST="RESET ROLE; SELECT (finish_requested_at = now()) || '|' || (finish_confirmed_at IS NULL AND finish_rejected_at IS NULL)
   || '|' || (SELECT count(*) FROM net.calls WHERE url LIKE 'driver-finish-request%' AND body->>'user_id' = '$RIDER')
   FROM public.rides WHERE id = '$R';"
# A SECURITY DEFINER helper owned like the RPCs: the 00634 guard lets it through (current_user
# is its owner) while auth.uid() is still the caller, so the write reaches the patched
# enforce_ride_update_columns exactly as an RPC's would.
PAYHELPER="SET LOCAL ROLE tricigo_owner;
  CREATE FUNCTION public.t_set_payment_method(p_method text, p_flag text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS \$h\$
  BEGIN
    PERFORM set_config('app.ride_payment_to_cash', COALESCE(p_flag, ''), true);
    UPDATE public.rides SET payment_method = p_method WHERE id = '$R';
  END \$h\$;
  RESET ROLE;"
# BEGIN; <setup as owner>; act as <uid>; <sql>; ROLLBACK
case_(){ printf "BEGIN; %s SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated; %s ROLLBACK;" "$1" "$2" "$3"; }
FIN(){ echo "SELECT public.driver_finish_ride('$R', '$1'${2:+, $2})"; }
# The call without printing its answer.
QUIET(){ echo "SELECT 1 WHERE ($(FIN $1 ${2:-})) IS NULL;"; }

fresh(){ fresh_setup "$@" || { echo "scaffold failed" >&2; exit 2; }; }
fresh_setup(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || return 1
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

fresh $DB || { echo "scaffold failed" >&2; exit 2; }
LIVE_MD5=$(sed -n "s/^-- live \([a-z_]*\): md5 \([0-9a-f]*\)$/('\1','\2')/p" "$DIR/live-bodies.sql" | paste -sd, -)
val "S1 the live bodies load with their prod md5" \
  "SELECT count(*) FILTER (WHERE md5(p.prosrc) = v.m) || '/' || count(*) FROM (VALUES $LIVE_MD5) v(n, m)
   LEFT JOIN pg_proc p ON p.proname = v.n AND p.pronamespace = 'public'::regnamespace;" "4/4"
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
val "M4 a second call after completed changes nothing" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "$(QUIET accepted) SELECT ($(FIN accepted))->>'error'; SELECT ($(FIN completed))->>'error'; RESET ROLE;
   SELECT count(*) FROM public.complete_calls WHERE ride_id = '$R';")" "ride_changed;ride_not_active;1"
val "M7 a success is logged too" \
  "$(case_ "$(RIDE accepted cash) $TRIP" $DIEGO "$(QUIET accepted) RESET ROLE;
   SELECT outcome || '|' || (metadata->>'finished_via') || '|' || (metadata->>'final_fare_cup') FROM public.rpc_attempt_log
   WHERE rpc_name = 'driver_finish_ride' AND target_id = '$R';")" "completed|driver_trail|3000"
val "K1 a failed charge undoes the flip, the walk and the flags, and answers charge_failed (logged)" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '2 minutes'") $TRIP ALTER TABLE public.rides ADD CONSTRAINT t_charge_fails CHECK (status <> 'completed'); DELETE FROM net.calls;" $DIEGO "SELECT (x->>'error') || '|' || (x->>'sqlstate') || '|' || (x ? 'message') FROM ($(FIN accepted true) AS x) s; RESET ROLE;
   SELECT status || '|' || payment_method || '|' || COALESCE(finished_via, '-') || '|' || (driver_arrived_at IS NULL)
     || '|' || COALESCE(current_setting('app.ride_finish_walk', true), '') || COALESCE(current_setting('app.ride_payment_to_cash', true), '')
     || '|' || (SELECT count(*) FROM public.complete_calls WHERE ride_id = '$R') || '|' || (SELECT count(*) FROM net.calls)
     || '|' || (SELECT string_agg(outcome || ':' || (metadata->>'sqlstate') || ':' || (metadata->>'message' LIKE '%t_charge_fails%'), ',')
                FROM public.rpc_attempt_log WHERE rpc_name = 'driver_finish_ride' AND target_id = '$R')
   FROM public.rides WHERE id = '$R';")" "charge_failed|23514|false;accepted|tricicoin|-|true||0|0|charge_failed:23514:true"

echo "== from in_progress the destination point must come after the start =="
val "D1 a destination point the server got before pickup_at does not count" \
  "$(case_ "$(RIDE in_progress cash "driver_arrived_at = now() - interval '30 minutes', pickup_at = now() - interval '28 minutes'") $(PT "$PT_NEAR_B" $DP_DIEGO 35)
   UPDATE public.ride_location_events SET received_at = now() - interval '35 minutes' WHERE ride_id = '$R';" $DIEGO "SELECT ($(FIN in_progress))->>'reason';")" "no_dropoff_point"
val "D2 without received_at (rows before 00659) its recorded_at decides" \
  "$(case_ "$(RIDE in_progress cash "driver_arrived_at = now() - interval '30 minutes', pickup_at = now() - interval '28 minutes'") $(PT "$PT_NEAR_B" $DP_DIEGO 35)
   UPDATE public.ride_location_events SET received_at = NULL WHERE ride_id = '$R';" $DIEGO "SELECT ($(FIN in_progress))->>'reason';")" "no_dropoff_point"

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
   SELECT (SELECT finish_requested_at IS NOT NULL FROM public.rides WHERE id = '$R') || '|' || (SELECT count(*) FROM net.calls WHERE url LIKE 'driver-finish-request%')
     || '|' || (SELECT string_agg((body->>'user_id' = '$RIDER') || ':' || (body->>'category'), ',') FROM net.calls WHERE url LIKE 'driver-finish-request%');")" "awaiting_rider;true|1|true:system"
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
val "W9 the cash fallback on a mixed ride clears its wallet split" \
  "$(case_ "$(RIDE accepted mixed "finish_requested_at = now() - interval '2 minutes', cash_amount_cup = 1000, wallet_ratio = 0.5, wallet_amount_cup = 2000") $TRIP" $DIEGO "SELECT (x->>'status') || '|' || (x->>'cash_amount_cup') || '|' || (x->>'wallet_amount_cup') FROM ($(FIN accepted true) AS x) s; RESET ROLE;
   SELECT payment_method || '|' || (cash_amount_cup IS NULL AND wallet_ratio IS NULL AND wallet_amount_cup IS NULL) FROM public.rides WHERE id = '$R';")" "completed|3000|0;cash|true"
val "W10 an answer that is neither yes nor no is refused and records nothing" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', NULL)->>'error'; RESET ROLE;
   SELECT finish_confirmed_at IS NULL AND finish_rejected_at IS NULL FROM public.rides WHERE id = '$R';")" "invalid_answer;t"
val "M1 a no also blocks the cash fallback" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes', finish_rejected_at = now() - interval '2 minutes'") $TRIP" $DIEGO "SELECT ($(FIN accepted true))->>'error'; RESET ROLE;
   SELECT status || '|' || payment_method FROM public.rides WHERE id = '$R';")" "rider_rejected;accepted|tricicoin"
val "M2 a no, then a yes, charges" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes', finish_rejected_at = now() - interval '2 minutes'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', true)->>'status';
   SET LOCAL request.jwt.claim.sub = '$DIEGO'; SELECT ($(FIN accepted))->>'finished_via';")" "confirmed;driver_trail_rider_confirmed"
val "M3 a yes, then a no, refuses" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes', finish_confirmed_at = now() - interval '2 minutes'") $TRIP" $RIDER "SELECT public.rider_respond_ride_finish('$R', false)->>'status';
   SET LOCAL request.jwt.claim.sub = '$DIEGO'; SELECT ($(FIN accepted))->>'error';")" "rejected;rider_rejected"
val "M5 the passenger cannot answer once the ride ended" \
  "$(case_ "$(RIDE completed tricicoin "finish_requested_at = now() - interval '2 minutes'")" $RIDER "SELECT public.rider_respond_ride_finish('$R', true)->>'error';")" "ride_not_active"
val "M6 a second call while waiting sends no second push" \
  "$(case_ "$(RIDE accepted tricicoin) $TRIP DELETE FROM net.calls;" $DIEGO "SELECT ($(FIN accepted))->>'status'; SELECT ($(FIN accepted))->>'status'; RESET ROLE;
   SELECT count(*) FROM net.calls WHERE url LIKE 'driver-finish-request%';")" "awaiting_rider;awaiting_rider;1"

echo "== the finish state follows the driver =="
val "F1 an old no does not follow the ride to the next driver" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes', finish_rejected_at = now() - interval '2 minutes'") $HANDOVER $TRIP_ANA DELETE FROM net.calls;" $ANA "SELECT ($(FIN accepted))->>'status'; $FRESH_REQUEST")" "awaiting_rider;true|true|1"
val "F2 an old yes does not charge the next driver's trip" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes', finish_confirmed_at = now() - interval '2 minutes'") $HANDOVER $TRIP_ANA DELETE FROM net.calls;" $ANA "SELECT ($(FIN accepted))->>'status'; $FRESH_REQUEST")" "awaiting_rider;true|true|1"
val "F3 an old request gives the next driver no immediate cash fallback" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes'") $HANDOVER $TRIP_ANA DELETE FROM net.calls;" $ANA "SELECT ($(FIN accepted true))->>'status'; $FRESH_REQUEST")" "awaiting_rider;true|true|1"
val "F4 only a change of driver clears it" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '3 minutes', finish_confirmed_at = now() - interval '2 minutes', finish_rejected_at = now() - interval '1 minute'")" $DIEGO "RESET ROLE; SET LOCAL request.jwt.claim.sub = '';
   UPDATE public.rides SET pickup_address = 'Otra', updated_at = now() WHERE id = '$R';
   SELECT finish_requested_at IS NOT NULL AND finish_confirmed_at IS NOT NULL AND finish_rejected_at IS NOT NULL FROM public.rides WHERE id = '$R';
   UPDATE public.rides SET driver_id = '$DP_ANA' WHERE id = '$R';
   SELECT finish_requested_at IS NULL AND finish_confirmed_at IS NULL AND finish_rejected_at IS NULL FROM public.rides WHERE id = '$R';")" "t;t"

echo "== clients cannot write the finish state =="
err "Q1 the passenger cannot write finish_confirmed_at directly" \
  "$(case_ "$(RIDE accepted tricicoin "finish_requested_at = now() - interval '10 seconds'")" $RIDER "UPDATE public.rides SET finish_confirmed_at = now() WHERE id = '$R';")" "ride_column_via_rpc"
err "Q2 the driver cannot write finish_requested_at directly" \
  "$(case_ "$(RIDE accepted tricicoin)" $DIEGO "UPDATE public.rides SET finish_requested_at = now() WHERE id = '$R';")" "ride_column_via_rpc"

echo "== payment_method stays locked =="
err "P1 a driver still cannot change payment_method, even through an owner's function" \
  "$(case_ "$(RIDE accepted tricicoin) $PAYHELPER" $DIEGO "SELECT public.t_set_payment_method('cash', NULL);")" "cannot modify payment_method"
err "P2 the flag allows only tricicoin or mixed to cash" \
  "$(case_ "$(RIDE accepted cash) $PAYHELPER" $DIEGO "SELECT public.t_set_payment_method('tricicoin', '1');")" "cannot modify payment_method"
err "P3 the flag does not let a completed ride change payment_method" \
  "$(case_ "$(RIDE completed tricicoin) $PAYHELPER" $DIEGO "SELECT public.t_set_payment_method('cash', '1');")" "cannot modify payment_method"
val "P4 control: with the flag, an active TriciCoin ride does change to cash" \
  "$(case_ "$(RIDE accepted tricicoin) $PAYHELPER" $DIEGO "SELECT public.t_set_payment_method('cash', '1'); RESET ROLE;
   SELECT payment_method FROM public.rides WHERE id = '$R';")" "cash"

echo "== permissions =="
val "G1 anon cannot run the RPCs, clients cannot run the helpers" \
  "SELECT has_function_privilege('anon', 'public.driver_finish_ride(uuid, text, boolean)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.rider_respond_ride_finish(uuid, boolean)', 'EXECUTE')
       OR bool_or(has_function_privilege(r, f::regprocedure, 'EXECUTE'))
   FROM unnest(ARRAY['public._ride_trail_finish_proof(uuid)', 'public._driver_finish_log(uuid, uuid, jsonb, jsonb)',
                     'public.notify_rider_finish_request()', 'public.tg_rides_finish_state_reset()']) f,
        unnest(ARRAY['anon', 'authenticated']::name[]) r;" "f"
val "G2 authenticated can run both RPCs" \
  "SELECT has_function_privilege('authenticated', 'public.driver_finish_ride(uuid, text, boolean)', 'EXECUTE')
      AND has_function_privilege('authenticated', 'public.rider_respond_ride_finish(uuid, boolean)', 'EXECUTE');" "t"

if [ "$MIG" != "none" ]; then
  echo "== a copy with Windows line ends applies the same =="
  CRLF_DB=pr697crlf; fresh $CRLF_DB || { echo "scaffold failed" >&2; exit 2; }
  sed 's/$/\r/' "$MIG" > "$DIR/.crlf.sql"; apply $CRLF_DB "$DIR/.crlf.sql" >/dev/null && ok "X1 CRLF copy applies" || ko "X1 CRLF copy applies" "failed"
  rm -f "$DIR/.crlf.sql"
  val "X2 and leaves the same bodies" \
    "SELECT string_agg(proname || ':' || md5(prosrc), ' ' ORDER BY proname) FROM pg_proc WHERE proname IN ('enforce_ride_update_columns','notify_ride_status_change','notify_ride_status_sms');" \
    "enforce_ride_update_columns:2291e64eda11e941e0d2903af2c4b5d1 notify_ride_status_change:ad07cfa2447b827c44e29da6fb6ff0f0 notify_ride_status_sms:0e6bcd37e0800aebe598eb47cefbf3c3" $CRLF_DB
  echo "== a live body the migration does not know stops it =="
  NEG_DB=pr697neg
  # negcase <name> <sql run on a fresh base before the migration> <error the migration must stop with>
  negcase(){ local out rc
    fresh $NEG_DB || { echo "scaffold failed" >&2; exit 2; }
    run $NEG_DB "$2" >/dev/null || exit 2
    out=$(apply $NEG_DB "$MIG" 2>&1); rc=$?; check_rc "$rc" "$1"
    if [ $rc -ne 0 ] && echo "$out" | grep -q "$3"; then ok "$1"
    else ko "$1" "rc=$rc, expected an error like [$3], got [$(echo "$out" | paste -sd' ' -)]"; fi
    # Nothing of the migration stays behind.
    val "$1 (rolled back)" "SELECT to_regprocedure('public.driver_finish_ride(uuid, text, boolean)') IS NULL
      AND to_regprocedure('public.tg_rides_finish_state_reset()') IS NULL;" "t" $NEG_DB; }
  negcase "N1 an unknown notify_ride_status_sms aborts" \
    "CREATE OR REPLACE FUNCTION public.notify_ride_status_sms() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$;" \
    "notify_ride_status_sms() has an unknown body"
  negcase "N2 an unknown enforce_ride_update_columns aborts" \
    "CREATE OR REPLACE FUNCTION public.enforce_ride_update_columns() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$;" \
    "enforce_ride_update_columns() has an unknown body"
  negcase "N3 an unknown notify_ride_status_change aborts" \
    "CREATE OR REPLACE FUNCTION public.notify_ride_status_change() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$;" \
    "notify_ride_status_change() has an unknown body"
  negcase "N4 a BEFORE UPDATE trigger sorting before the 00634 guard aborts" \
    "CREATE FUNCTION public.t_noop() RETURNS trigger LANGUAGE plpgsql AS \$f\$ BEGIN RETURN NEW; END \$f\$;
     CREATE TRIGGER aa_probe BEFORE UPDATE ON public.rides FOR EACH ROW EXECUTE FUNCTION public.t_noop();" \
    "rides_client_write_guard must fire first"
fi

echo "PASS=$PASS FAIL=$FAIL"; [ "$FAIL" -eq 0 ]
