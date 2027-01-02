#!/usr/bin/env bash
# Rehearsal runner for migration 00714 (TG-42: caps on the "Conéctate" reminders).
#   supabase/tests/00714/run.sh none
#       -> scaffold (prod's live notify_offline_drivers_for_searching_rides) + the behaviour checks
#          (RED: without 00714 there is no daily cap and no ignored-streak rest)
#   supabase/tests/00714/run.sh supabase/migrations/00714_driver_reactivation_push_caps.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proofs (GREEN)
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod: postgres),
# with search_path = ''. Needs PostGIS. Cluster: CLAUDE.md § "Cómo probar migraciones SQL de verdad".
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00714/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr714}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
NEW_MD5=028212856e674508b0f386c9b836a1d6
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

# Five approved, offline triciclo drivers (D1..D5) and one triciclo ride searching for 5 minutes.
SEED="TRUNCATE driver_profiles, vehicles, rides, driver_reactivation_pushes, driver_heartbeat_log, test_http_calls;
INSERT INTO driver_profiles (id, user_id) SELECT ('d0000000-0000-0000-0000-00000000000' || n)::uuid, ('a0000000-0000-0000-0000-00000000000' || n)::uuid FROM generate_series(1, 5) n;
INSERT INTO vehicles (driver_id, type) SELECT id, 'triciclo' FROM driver_profiles;
INSERT INTO rides (id, customer_id, status, service_type, created_at)
  VALUES ('11111111-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'searching', 'triciclo_basico', now() - interval '5 minutes');"
CALL="SELECT public.notify_offline_drivers_for_searching_rides()"
PUSHED="SELECT string_agg(right(u, 1), ',' ORDER BY u) FROM (SELECT body FROM test_http_calls ORDER BY id DESC LIMIT 1) c, jsonb_array_elements_text(c.body->'user_ids') u"
ROW="SELECT pushes_today || '/' || ignored_streak || '/' || (push_day = (now() AT TIME ZONE 'America/Havana')::date) FROM driver_reactivation_pushes WHERE driver_profile_id = 'd0000000-0000-0000-0000-00000000000"
TODAY="(now() AT TIME ZONE 'America/Havana')::date"

checks(){
  local db="$1"
  run "$db" "$SEED" >/dev/null || exit 2
  val "T1 the first round reminds all five drivers" "$CALL" "5" "$db"
  val "T1 one batch, to D1..D5" "$PUSHED" "1,2,3,4,5" "$db"
  val "T1 D1 counts 1 today, streak 1" "${ROW}1'" "1/1/true" "$db"
  val "T2 the 30-minute cooldown still holds" "$CALL" "0" "$db"

  # Half an hour later. D1 already had 2 today; D3 ignored 5 in a row; D4 too, but came online since
  # (online and offline again: the trigger sets its streak to 0); D5's counter is from yesterday.
  run "$db" "UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '31 minutes';
             UPDATE driver_reactivation_pushes SET pushes_today = 2 WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000001';
             UPDATE driver_reactivation_pushes SET ignored_streak = 5 WHERE driver_profile_id IN ('d0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000004');
             UPDATE driver_profiles SET is_online = true WHERE id = 'd0000000-0000-0000-0000-000000000004';
             UPDATE driver_profiles SET is_online = false WHERE id = 'd0000000-0000-0000-0000-000000000004';
             UPDATE driver_reactivation_pushes SET push_day = $TODAY - 1, pushes_today = 9 WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000005';" >/dev/null
  val "T3 the cap and the rest leave out D1 and D3" "$CALL" "3" "$db"
  val "T3 the batch goes to D2, D4 and D5" "$PUSHED" "2,4,5" "$db"
  val "T3 D2: second of the day, streak 2" "${ROW}2'" "2/2/true" "$db"
  val "T3 D4 came online since the last one: streak back to 1" "${ROW}4'" "2/1/true" "$db"
  val "T3 D5: a new day restarts the count" "${ROW}5'" "1/2/true" "$db"
  val "T3 D1 is untouched (2 today)" "${ROW}1'" "2/1/true" "$db"
  val "T3 D3 is untouched (resting, never online since)" "${ROW}3'" "1/5/true" "$db"

  # A week later D3's rest is over (and it never came online in between): one more reminder,
  # and the streak keeps counting.
  run "$db" "UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '8 days', push_day = $TODAY - 8 WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000003';
             UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '1 minute' WHERE driver_profile_id <> 'd0000000-0000-0000-0000-000000000003';" >/dev/null
  val "T4 after the rest D3 gets one more" "$CALL" "1" "$db"
  val "T4 D3: streak 6" "${ROW}3'" "1/6/true" "$db"
  # Half an hour later: D3 rests again; D1, D2 and D4 already had 2 today; only D5 (1 today) goes.
  val "T4 the next half hour only D5 is left" "UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '31 minutes'; $CALL" "1" "$db"
  val "T4 and the batch is D5 alone" "$PUSHED" "5" "$db"

  # Settings: 0 turns each rule off; the kill switch still wins.
  run "$db" "UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '31 minutes';
             UPDATE platform_config SET value = '0' WHERE key IN ('reactivation_push_daily_cap', 'reactivation_push_ignored_limit');" >/dev/null
  val "T5 with both rules at 0, everyone past the cooldown is reminded" "$CALL" "5" "$db"
  run "$db" "UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '31 minutes';
             UPDATE platform_config SET value = 'false' WHERE key = 'reactivation_push_enabled';" >/dev/null
  val "T6 the kill switch still stops everything" "$CALL" "0" "$db"

  # The review's case: streak 5, the driver comes online, the reminders stay off for more than
  # the 30 days driver_heartbeat_log keeps (00576). The reset must survive the pruning.
  run "$db" "UPDATE platform_config SET value = 'true' WHERE key = 'reactivation_push_enabled';
             UPDATE platform_config SET value = '2' WHERE key = 'reactivation_push_daily_cap';
             UPDATE platform_config SET value = '5' WHERE key = 'reactivation_push_ignored_limit';
             UPDATE driver_reactivation_pushes SET ignored_streak = 5, last_pushed_at = now() - interval '40 days', push_day = $TODAY - 40
              WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000002';" >/dev/null
  run "$db" "UPDATE driver_profiles SET is_online = true WHERE id = 'd0000000-0000-0000-0000-000000000002'" >/dev/null || exit 2
  val "T7 coming online sets the streak to 0 at once" "SELECT ignored_streak FROM driver_reactivation_pushes WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000002'" "0" "$db"
  run "$db" "UPDATE driver_profiles SET is_online = false WHERE id = 'd0000000-0000-0000-0000-000000000002';
             DELETE FROM driver_heartbeat_log;
             UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '1 minute' WHERE driver_profile_id <> 'd0000000-0000-0000-0000-000000000002';" >/dev/null
  val "T7 after the heartbeat log is pruned, the next reminder still goes" "$CALL" "1" "$db"
  val "T7 and starts a streak of 1, not 6 (no 7-day rest)" "${ROW}2'" "1/1/true" "$db"
  run "$db" "UPDATE driver_reactivation_pushes SET last_pushed_at = now() - interval '31 minutes' WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000002'" >/dev/null || exit 2
  val "T7 half an hour later it is reminded again (no rest)" "$CALL" "1" "$db"

  # The trigger never stops a driver from going online, even when the reset fails.
  run "$db" "UPDATE driver_reactivation_pushes SET ignored_streak = 3 WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000003';
             ALTER TABLE driver_reactivation_pushes ADD CONSTRAINT t8_no_zero CHECK (ignored_streak > 0) NOT VALID;" >/dev/null
  local w; w=$(run "$db" "UPDATE driver_profiles SET is_online = true WHERE id = 'd0000000-0000-0000-0000-000000000003'") || exit 2
  if echo "$w" | grep -q "WARNING:  driver_profiles_reset_reactivation_streak"; then ok "T8 a failing reset is a WARNING"; else ko "T8 a failing reset is a WARNING" "got [$w]"; fi
  val "T8 and the driver is online anyway" "SELECT is_online FROM driver_profiles WHERE id = 'd0000000-0000-0000-0000-000000000003'" "t" "$db"
  val "T8 and the streak keeps its value" "SELECT ignored_streak FROM driver_reactivation_pushes WHERE driver_profile_id = 'd0000000-0000-0000-0000-000000000003'" "3" "$db"
  run "$db" "ALTER TABLE driver_reactivation_pushes DROP CONSTRAINT t8_no_zero" >/dev/null || exit 2
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S0 the scaffold carries prod's live body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "dc738b434302e9f010ca8ff28d72b125"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the patched body" "SELECT md5(prosrc) || '/' || prosecdef FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "$NEW_MD5/true"
  val "M3 the three settings, with their defaults" "SELECT string_agg(key || '=' || value, ',' ORDER BY key) FROM platform_config WHERE key IN ('reactivation_push_daily_cap', 'reactivation_push_ignored_limit', 'reactivation_push_ignored_pause_days')" "reactivation_push_daily_cap=2,reactivation_push_ignored_limit=5,reactivation_push_ignored_pause_days=7"
  val "M4 an existing setting is not overwritten" "UPDATE platform_config SET value = '3' WHERE key = 'reactivation_push_daily_cap'; SELECT 1" "1"
  apply_err $DB "$MIG" >/dev/null
  val "M4 (after a re-run, still 3)" "SELECT value FROM platform_config WHERE key = 'reactivation_push_daily_cap'" "3"
  run $DB "UPDATE platform_config SET value = '2' WHERE key = 'reactivation_push_daily_cap'" >/dev/null || exit 2
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'notify_offline_drivers_for_searching_rides'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proofs =="
  fresh ${DB}n || { echo "scaffold failed" >&2; exit 2; }
  run ${DB}n "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.notify_offline_drivers_for_searching_rides()'::regprocedure), 'v_total        INT := 0;', 'v_total        INT := 0; -- someone else'); END \$m\$;" >/dev/null || exit 2
  r=$(apply_err ${DB}n "$MIG") || exit 2
  if echo "$r" | grep -q "unknown body"; then ok "N1 an unknown body stops the migration"; else ko "N1 an unknown body stops the migration" "$r"; fi
  val "N1 and leaves the table unchanged" "SELECT count(*) FROM information_schema.columns WHERE table_name = 'driver_reactivation_pushes' AND column_name = 'ignored_streak'" "0" ${DB}n
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
