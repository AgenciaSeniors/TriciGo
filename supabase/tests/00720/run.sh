#!/usr/bin/env bash
# Rehearsal runner for migration 00720 (TG-9 point 9: the pickup photo of a delivery).
#   supabase/tests/00720/run.sh none
#       -> scaffold (prod's live tg_rides_require_delivery_proof) + the behaviour checks
#          (RED: the driver starts a delivery with no pickup photo)
#   supabase/tests/00720/run.sh supabase/migrations/00720_delivery_pickup_photo_required.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proof (GREEN)
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod:
# postgres), with search_path = ''. No PostGIS needed.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00720/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr720}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
LIVE_MD5=96a9eb2e83ff763cc1b9067765589fd2
NEW_MD5=fae9a2d6d5279c09776b7f383d3e5520
PASS=0; FAIL=0
HELD=""  # the output of the session that holds the ride, removed on every way out
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ local out rc=0; out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | sed 's/^NOTICE:  //' | paste -sd';' -; exit "${PIPESTATUS[0]}" ) || rc=$?; check_rc "$rc" "${CHECK_NAME:-run}"; printf '%s\n' "$out"; }
val(){ local r CHECK_NAME="$1"; r=$(run "${4:-$DB}" "$2") || exit 2; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
fresh(){ fresh_setup "$@" || { echo "scaffold failed" >&2; exit 2; }; }
fresh_setup(){ "$BIN/psql" $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || return 1
         "$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/scaffold.sql" >/dev/null 2>&1; }
apply_err(){ local out; if out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1); then echo applied;
             else check_rc "$?" "apply_err"; echo "$out" | tr -d '\r' | grep -m1 ERROR || true; fi; }

DRIVER_U=b0000000-0000-0000-0000-000000000001
ADMIN_U=b0000000-0000-0000-0000-000000000002
OPER_U=b0000000-0000-0000-0000-000000000003
RIDER_U=b0000000-0000-0000-0000-000000000004
R(){ echo "'22222222-0000-0000-0000-00000000000$1'"; }
# R1 delivery at the pickup, no photo. R2 delivery at the pickup, with the photo.
# R3 passenger ride at the pickup. R4..R6 deliveries at the pickup, no photo (support, admin, no JWT).
# R7 delivery in progress with no delivery proof. R8 delivery at the pickup, no photo (cancel).
SEED="TRUNCATE users, driver_profiles, rides, delivery_details;
INSERT INTO users (id, role) VALUES ('$DRIVER_U', 'driver'), ('$ADMIN_U', 'admin'), ('$OPER_U', 'operator'), ('$RIDER_U', 'customer');
INSERT INTO driver_profiles (id, user_id) VALUES ('d2000000-0000-0000-0000-000000000001', '$DRIVER_U');
INSERT INTO rides (id, driver_id, ride_mode, status) VALUES
  ($(R 1), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup'),
  ($(R 2), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup'),
  ($(R 3), 'd2000000-0000-0000-0000-000000000001', 'passenger', 'arrived_at_pickup'),
  ($(R 4), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup'),
  ($(R 5), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup'),
  ($(R 6), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup'),
  ($(R 7), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'in_progress'),
  ($(R 8), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup');
INSERT INTO delivery_details (ride_id, pickup_photo_url) VALUES
  ($(R 1), NULL), ($(R 2), 'https://example.test/pickup.jpg'), ($(R 4), NULL), ($(R 5), NULL),
  ($(R 6), NULL), ($(R 7), 'https://example.test/pickup.jpg'), ($(R 8), NULL);"
# Runs an UPDATE as a user (or with no JWT) and prints "ok" or "err|<message>|<detail>".
TRY(){ local who="$1" sql="$2" set=""
  [ -n "$who" ] && set="SET request.jwt.claim.sub = '$who';"
  echo "$set DO \$t\$ DECLARE d text; BEGIN $sql; RAISE NOTICE 'ok';
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL; RAISE NOTICE 'err|%|%', SQLERRM, d; END \$t\$;"; }
START(){ echo "UPDATE public.rides SET status = 'in_progress' WHERE id = $(R $1)"; }
STATUS(){ echo "SELECT status FROM rides WHERE id = $(R $1)"; }

checks(){
  local db="$1"
  run "$db" "$SEED" >/dev/null || exit 2
  val "T1 the driver cannot start a delivery without the pickup photo" "$(TRY $DRIVER_U "$(START 1)")" \
      "err|Toma la foto del paquete antes de empezar el envío.|pickup_photo_required" "$db"
  val "T1 and the delivery stays at the pickup" "$(STATUS 1)" "arrived_at_pickup" "$db"
  val "T2 with the photo, the driver starts it" "$(TRY $DRIVER_U "$(START 2)")" "ok" "$db"
  val "T3 a passenger ride needs no photo" "$(TRY $DRIVER_U "$(START 3)")" "ok" "$db"
  val "T4 support (an operator) can still start it" "$(TRY $OPER_U "$(START 4)")" "ok" "$db"
  val "T5 an admin can still start it" "$(TRY $ADMIN_U "$(START 5)")" "ok" "$db"
  val "T6 cron or the service role (no JWT) can still start it" "$(TRY '' "$(START 6)")" "ok" "$db"
  val "T7 completing still needs the recipient code and the delivery photo" \
      "$(TRY $DRIVER_U "UPDATE public.rides SET status = 'completed' WHERE id = $(R 7)")" \
      "err|cargo_delivery_proof_required: recipient OTP and delivery photo are required to complete a cargo ride|" "$db"
  val "T8 the driver can still cancel a delivery with no photo" \
      "$(TRY $DRIVER_U "UPDATE public.rides SET status = 'canceled' WHERE id = $(R 8)")" "ok" "$db"
}

# record_delivery_photo (section 2): the check and the write of the proof with the ride locked.
Q(){ echo "'33333333-0000-0000-0000-0000000000$1'"; }
# Q01 at the pickup, Q02 in progress, Q03 completed with a proof already there, Q04 a passenger
# ride, Q05 a delivery with no delivery_details row, Q06 in progress (canceled during the call).
PSEED="DELETE FROM delivery_details WHERE ride_id::text LIKE '33333333%'; DELETE FROM rides WHERE id::text LIKE '33333333%';
INSERT INTO rides (id, driver_id, ride_mode, status) VALUES
  ($(Q 01), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'arrived_at_pickup'),
  ($(Q 02), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'in_progress'),
  ($(Q 03), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'completed'),
  ($(Q 04), 'd2000000-0000-0000-0000-000000000001', 'passenger', 'in_progress'),
  ($(Q 05), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'in_progress'),
  ($(Q 06), 'd2000000-0000-0000-0000-000000000001', 'cargo', 'in_progress');
INSERT INTO delivery_details (ride_id, pickup_photo_url, delivery_photo_url) VALUES
  ($(Q 01), NULL, NULL), ($(Q 02), 'https://example.test/pickup.jpg', NULL),
  ($(Q 03), 'https://example.test/pickup.jpg', 'https://example.test/original.jpg'),
  ($(Q 04), NULL, NULL), ($(Q 06), 'https://example.test/pickup.jpg', NULL);"
CALL(){ echo "SELECT public.record_delivery_photo($(Q $1), '$2', 'https://example.test/$3.jpg', '$4')"; }
PHOTO(){ echo "SELECT coalesce($1_photo_url, '-') FROM delivery_details WHERE ride_id = $(Q $2)"; }
SIG="public.record_delivery_photo(uuid, text, text, uuid)"

photo_checks(){
  local db="$1"
  run "$db" "$PSEED" >/dev/null || exit 2
  val "P1 the driver records the pickup photo at the pickup" "$(CALL 01 pickup p1 $DRIVER_U)" "ok" "$db"
  val "P1 and it is stored" "$(PHOTO pickup 01)" "https://example.test/p1.jpg" "$db"
  val "P2 the driver records the delivery photo on the way" "$(CALL 02 delivery d2 $DRIVER_U)" "ok" "$db"
  val "P3 a completed delivery keeps its proof" "$(CALL 03 delivery d3 $DRIVER_U)" "wrong_ride_status" "$db"
  val "P3 and the proof is the original one" "$(PHOTO delivery 03)" "https://example.test/original.jpg" "$db"
  val "P4 support (an admin) still writes at any step" "$(CALL 03 delivery d4 $ADMIN_U)" "ok" "$db"
  val "P5 someone who is not the driver is refused" "$(CALL 02 delivery x $RIDER_U)" "forbidden_not_ride_driver" "$db"
  val "P6 an operator is not support here (as before)" "$(CALL 02 delivery x $OPER_U)" "forbidden_not_ride_driver" "$db"
  val "P7 a passenger ride has no delivery proof" "$(CALL 04 delivery x $DRIVER_U)" "not_a_delivery" "$db"
  val "P8 a delivery without details says so" "$(CALL 05 delivery x $DRIVER_U)" "delivery_details_not_found" "$db"
  val "P9 an unknown ride" "$(CALL 99 delivery x $DRIVER_U)" "ride_not_found" "$db"
  val "P10 an unknown phase" "$(CALL 01 completed x $DRIVER_U)" "invalid_phase" "$db"
  val "P11 only the service role can run it" \
      "SELECT has_function_privilege('anon', '$SIG', 'EXECUTE') || '/' || has_function_privilege('authenticated', '$SIG', 'EXECUTE') || '/' || has_function_privilege('service_role', '$SIG', 'EXECUTE')" \
      "false/false/true" "$db"
  # The race the review reproduced: the ride is canceled while the photo is uploading. The cancel
  # holds the ride until it sees the call waiting for a lock (10 s at most), so the test does not
  # depend on how long a psql takes to start; the call starts once the cancel has the ride.
  HELD="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$HELD"' EXIT
  "$BIN/psql" $CONN -d "$db" -qAt -v ON_ERROR_STOP=1 -c "BEGIN;
    UPDATE public.rides SET status = 'canceled' WHERE id = $(Q 06);
    DO \$h\$ DECLARE v_waited boolean := false; BEGIN
      FOR i IN 1..200 LOOP
        PERFORM pg_stat_clear_snapshot();
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
                        WHERE application_name = 'r1call' AND datname = current_database() AND wait_event_type = 'Lock') INTO v_waited;
        EXIT WHEN v_waited;
        PERFORM pg_sleep(0.05);
      END LOOP;
      RAISE NOTICE 'waited=%', v_waited;
    END \$h\$;
    COMMIT;" >"$HELD" 2>&1 &
  local holder=$! i
  for i in $(seq 1 200); do
    local lock_state; lock_state=$(run "$db" "SELECT 1 FROM public.rides WHERE id = $(Q 06) FOR UPDATE SKIP LOCKED") || exit 2
    [ -z "$lock_state" ] && break
    sleep 0.05
  done
  PGAPPNAME=r1call val "R1 a delivery canceled during the call keeps no new proof" \
      "SELECT public.record_delivery_photo($(Q 06), 'delivery', 'https://example.test/late.jpg', '$DRIVER_U')" \
      "wrong_ride_status" "$db"
  wait "$holder"; check_rc "$?" "R1 cancel holder"
  if grep -q 'waited=t' "$HELD"; then ok "R1 and the call waited for the cancel"
  else ko "R1 and the call waited for the cancel" "$(tr -d '\r' < "$HELD" | paste -sd';' -)"; fi
  rm -f "$HELD"
  val "R1 and the canceled delivery has no delivery photo" "$(PHOTO delivery 06)" "-" "$db"
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S0 the scaffold carries prod's live body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_rides_require_delivery_proof'" "$LIVE_MD5"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the patched body, still SECURITY DEFINER" \
      "SELECT md5(prosrc) || '/' || prosecdef FROM pg_proc WHERE proname = 'tg_rides_require_delivery_proof'" "$NEW_MD5/true"
fi

echo "== behaviour =="
checks $DB
echo "== record_delivery_photo =="
photo_checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF" "$HELD"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_rides_require_delivery_proof'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proof =="
  fresh ${DB}n || { echo "scaffold failed" >&2; exit 2; }
  run ${DB}n "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_rides_require_delivery_proof()'::regprocedure), 'RETURN NEW;
END;', 'RETURN NEW; -- someone else
END;'); END \$m\$;" >/dev/null
  r=$(apply_err ${DB}n "$MIG") || exit 2
  if echo "$r" | grep -q "unknown body"; then ok "N1 an unknown body stops the migration"; else ko "N1 an unknown body stops the migration" "$r"; fi
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
