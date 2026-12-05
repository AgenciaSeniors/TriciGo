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
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ "$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | sed 's/^NOTICE:  //' | paste -sd';' -; }
val(){ local r; r=$(run "${4:-$DB}" "$2"); if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
fresh(){ "$BIN/psql" $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || return 1
         "$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/scaffold.sql" >/dev/null 2>&1; }
apply_err(){ local out; if out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1); then echo applied;
             else echo "$out" | tr -d '\r' | grep -m1 ERROR; fi; }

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
  run "$db" "$SEED" >/dev/null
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

echo "== reset database =="
fresh $DB || { echo "scaffold failed"; exit 1; }
val "S0 the scaffold carries prod's live body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_rides_require_delivery_proof'" "$LIVE_MD5"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG"); [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG"); [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the patched body, still SECURITY DEFINER" \
      "SELECT md5(prosrc) || '/' || prosecdef FROM pg_proc WHERE proname = 'tg_rides_require_delivery_proof'" "$NEW_MD5/true"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)"; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed"; exit 1; }
  r=$(apply_err ${DB}w "$CRLF")
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_rides_require_delivery_proof'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proof =="
  fresh ${DB}n || { echo "scaffold failed"; exit 1; }
  run ${DB}n "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_rides_require_delivery_proof()'::regprocedure), 'RETURN NEW;
END;', 'RETURN NEW; -- someone else
END;'); END \$m\$;" >/dev/null
  r=$(apply_err ${DB}n "$MIG")
  if echo "$r" | grep -q "unknown body"; then ok "N1 an unknown body stops the migration"; else ko "N1 an unknown body stops the migration" "$r"; fi
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
