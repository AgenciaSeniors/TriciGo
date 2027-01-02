#!/usr/bin/env bash
# Rehearsal runner for migration 00718 (TG-9 point 13: the recipient SMS of a delivery).
#   supabase/tests/00718/run.sh none
#       -> scaffold (prod's live notify_delivery_recipient_on_accept) + the behaviour checks
#          (RED: a test account's delivery texts its recipient, and names go into the SMS as typed)
#   supabase/tests/00718/run.sh supabase/migrations/00718_delivery_recipient_sms_test_and_names.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proof (GREEN)
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod:
# postgres), with search_path = ''. No PostGIS needed.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00718/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr718}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
LIVE_MD5=27ad1ad563f821a01cf7802a52912d0e
NEW_MD5=7f3f313226cfa3f5a07fa28155b3225f
PASS=0; FAIL=0
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
run(){ local out rc=0; out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -c "$2" 2>&1 | tr -d '\r' | sed '/^$/d' | paste -sd';' -; exit "${PIPESTATUS[0]}" ) || rc=$?; check_rc "$rc" "${CHECK_NAME:-run}"; printf '%s\n' "$out"; }
val(){ local r CHECK_NAME="$1"; r=$(run "${4:-$DB}" "$2") || exit 2; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
fresh(){ fresh_setup "$@" || { echo "scaffold failed" >&2; exit 2; }; }
fresh_setup(){ "$BIN/psql" $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1" -c "CREATE DATABASE $1" >/dev/null 2>&1 || return 1
         "$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -f "$DIR/scaffold.sql" >/dev/null 2>&1; }
apply_err(){ local out; if out=$("$BIN/psql" $CONN -d "$1" -qAt -v ON_ERROR_STOP=1 -1 -c "$AS_OWNER" -f "$2" 2>&1); then echo applied;
             else check_rc "$?" "apply_err"; echo "$out" | tr -d '\r' | grep -m1 ERROR || true; fi; }

U(){ echo "'c0000000-0000-0000-0000-00000000000$1'"; }
R(){ echo "'11111111-0000-0000-0000-00000000000$1'"; }
# C1 a real rider; C2 a test account; C3 a real rider whose name carries markup.
# R1..R3 deliveries searching a driver, one per sender; R4 a passenger ride.
SEED="TRUNCATE users, rides, delivery_details, rpc_attempt_log, test_http_calls;
INSERT INTO users (id, full_name, is_test) VALUES
  ($(U 1), 'Carlos Pérez', false), ($(U 2), 'María Prueba', true), ($(U 3), 'Juan<script>alert(1)</script> Gómez', false);
INSERT INTO rides (id, customer_id, ride_mode, status, share_token, estimated_duration_s) VALUES
  ($(R 1), $(U 1), 'cargo', 'searching', 'tok1', 600),
  ($(R 2), $(U 2), 'cargo', 'searching', 'tok2', 600),
  ($(R 3), $(U 3), 'cargo', 'searching', 'tok3', NULL),
  ($(R 4), $(U 1), 'passenger', 'searching', 'tok4', 600);
INSERT INTO delivery_details (ride_id, recipient_phone, recipient_name, delivery_otp) VALUES
  ($(R 1), '+5352223344', 'Ana López', '4821'),
  ($(R 2), '+5352223355', 'Luis', '1234'),
  ($(R 3), '+5352223366', 'http://phish.example/x Pérez', '1111');"
ACCEPT(){ echo "UPDATE rides SET status = 'accepted' WHERE id = $(R $1);"; }
CALLS="SELECT count(*) FROM test_http_calls"
LAST="SELECT (body->>'phone') || '|' || (body->>'body') FROM test_http_calls ORDER BY id DESC LIMIT 1"

checks(){
  local db="$1"
  run "$db" "$SEED" >/dev/null || exit 2

  # T1 a real rider's delivery: the recipient gets the SMS, as before.
  run "$db" "$(ACCEPT 1)" >/dev/null || exit 2
  val "T1 a real rider's delivery texts the recipient" "$CALLS" "1" "$db"
  val "T1 with the same text as before" "$LAST" \
      "+5352223344|Ana, Carlos te envia un paquete via TriciGo. ETA ~10 min. Sigue tu envio: https://tricigo.com/track/share/tok1 Codigo para recibir: 4821" "$db"

  # T2 a test account's delivery texts nobody, and says so in rpc_attempt_log.
  run "$db" "$(ACCEPT 2)" >/dev/null || exit 2
  val "T2 a test account's delivery texts nobody" "$CALLS" "1" "$db"
  val "T2 and leaves a row in rpc_attempt_log" \
      "SELECT rpc_name || '|' || outcome || '|' || (caller_uid = $(U 2))::text FROM rpc_attempt_log WHERE target_id = $(R 2)" \
      "notify_delivery_recipient_on_accept|skipped_test_sender|true" "$db"
  val "T2 the ride is still marked as handled" "SELECT delivery_recipient_notified_at IS NOT NULL FROM rides WHERE id = $(R 2)" "t" "$db"

  # T3 names typed with a link or markup reach the SMS as letters only.
  run "$db" "$(ACCEPT 3)" >/dev/null || exit 2
  val "T3 names go into the SMS as letters only" "$LAST" \
      "+5352223366|httpphishexamplex, Juanscriptalertscrip te envia un paquete via TriciGo. Sigue tu envio: https://tricigo.com/track/share/tok3 Codigo para recibir: 1111" "$db"

  # T4 a passenger ride texts nobody (the trigger's WHEN), and a second accept does not repeat the SMS.
  run "$db" "$(ACCEPT 4)" >/dev/null || exit 2
  val "T4 a passenger ride texts nobody" "$CALLS" "2" "$db"
  run "$db" "UPDATE rides SET status = 'searching' WHERE id = $(R 1); $(ACCEPT 1)" >/dev/null || exit 2
  val "T4 a second accept does not text again" "$CALLS" "2" "$db"
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S0 the scaffold carries prod's live body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_delivery_recipient_on_accept'" "$LIVE_MD5"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the patched body, still SECURITY DEFINER" "SELECT md5(prosrc) || '/' || prosecdef FROM pg_proc WHERE proname = 'notify_delivery_recipient_on_accept'" "$NEW_MD5/true"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_delivery_recipient_on_accept'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proof =="
  fresh ${DB}n || { echo "scaffold failed" >&2; exit 2; }
  run ${DB}n "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.notify_delivery_recipient_on_accept()'::regprocedure), 'v_otp TEXT;', 'v_otp TEXT; -- someone else'); END \$m\$;" >/dev/null || exit 2
  r=$(apply_err ${DB}n "$MIG") || exit 2
  if echo "$r" | grep -q "unknown body"; then ok "N1 an unknown body stops the migration"; else ko "N1 an unknown body stops the migration" "$r"; fi
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
