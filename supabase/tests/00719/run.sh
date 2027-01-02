#!/usr/bin/env bash
# Rehearsal runner for migration 00719 (TG-9 point 3: the delivery vehicle picker).
#   supabase/tests/00719/run.sh none
#       -> scaffold (prod's live get_cargo_vehicle_caps) + the behaviour checks
#          (RED: vehicles of pending, suspended, stale and test drivers count)
#   supabase/tests/00719/run.sh supabase/migrations/00719_cargo_caps_reachable_drivers.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proof (GREEN)
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod:
# postgres), with search_path = ''. No PostGIS needed.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00719/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr719}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
LIVE_MD5=e4d063916fcd783dbec9371253d9fbfb
NEW_MD5=e745bfcc0a1b490f412f4f8c8c3c01b7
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

U(){ echo "'a0000000-0000-0000-0000-00000000000$1'"; }   # users
D(){ echo "'d0000000-0000-0000-0000-00000000000$1'"; }   # driver_profiles
V(){ echo "'e0000000-0000-0000-0000-00000000000$1'"; }   # vehicles
# 1 and 2: approved real moto drivers (1 h and 10 days since their last heartbeat): they count.
# 3 pending moto (900 kg), 4 suspended triciclo (2000 kg), 5 approved triciclo silent for 60 days
# (1500 kg), 6 approved test-account auto (800 kg): they do not count.
# 7 approved auto that does not accept cargo, 8 approved confort with an inactive vehicle: they never counted.
# 9 approved triciclo (300 kg, no categories): it counts.
SEED="TRUNCATE users, driver_profiles, vehicles;
INSERT INTO users (id, is_test) VALUES
  ($(U 1), false), ($(U 2), false), ($(U 3), false), ($(U 4), false), ($(U 5), false),
  ($(U 6), true), ($(U 7), false), ($(U 8), false), ($(U 9), false), ($(U 0), false), ('a0000000-0000-0000-0000-0000000000aa', true);
INSERT INTO driver_profiles (id, user_id, status, last_heartbeat_at) VALUES
  ($(D 1), $(U 1), 'approved', now() - interval '1 hour'),
  ($(D 2), $(U 2), 'approved', now() - interval '10 days'),
  ($(D 3), $(U 3), 'pending_verification', now()),
  ($(D 4), $(U 4), 'suspended', now()),
  ($(D 5), $(U 5), 'approved', now() - interval '60 days'),
  ($(D 6), $(U 6), 'approved', now()),
  ($(D 7), $(U 7), 'approved', now()),
  ($(D 8), $(U 8), 'approved', now()),
  ($(D 9), $(U 9), 'approved', now());
INSERT INTO vehicles (id, driver_id, type, is_active, accepts_cargo, max_cargo_weight_kg,
                      max_cargo_length_cm, max_cargo_width_cm, max_cargo_height_cm, accepted_cargo_categories) VALUES
  ($(V 1), $(D 1), 'moto', true, true, 20, 40, 30, 30, '{documents,food}'),
  ($(V 2), $(D 2), 'moto', true, true, 50, 35, 25, 20, '{fragile}'),
  ($(V 3), $(D 3), 'moto', true, true, 900, 200, 100, 100, '{furniture}'),
  ($(V 4), $(D 4), 'triciclo', true, true, 2000, 300, 150, 150, '{furniture}'),
  ($(V 5), $(D 5), 'triciclo', true, true, 1500, 250, 150, 150, '{appliances}'),
  ($(V 6), $(D 6), 'auto', true, true, 800, 150, 100, 80, '{electronics}'),
  ($(V 7), $(D 7), 'auto', true, false, 500, 100, 100, 100, '{electronics}'),
  ($(V 8), $(D 8), 'confort', false, true, 300, 100, 100, 100, '{electronics}'),
  ($(V 9), $(D 9), 'triciclo', true, true, 300, 60, 50, 50, NULL);"
# A rider asks, as the app does: role authenticated with the JWT subject set.
AS_RIDER(){ echo "SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '$1', false);
  SELECT vehicle_type || '|' || max_weight_kg || '|' || max_length_cm || '|' || max_width_cm || '|' || max_height_cm
         || '|' || accepted_categories::text || '|' || available_count FROM public.get_cargo_vehicle_caps();"; }
REAL_RIDER=a0000000-0000-0000-0000-000000000000
TEST_RIDER=a0000000-0000-0000-0000-0000000000aa
EXPECTED="triciclo|300|60|50|50|{}|1;moto|50|40|30|30|{documents,food,fragile}|2"

checks(){
  local db="$1"
  run "$db" "$SEED" >/dev/null || exit 2
  # The set_config line prints the subject first; drop it.
  local r; r=$(run "$db" "$(AS_RIDER $REAL_RIDER)" | sed "s/^$REAL_RIDER;//"; exit "${PIPESTATUS[0]}") || exit 2
  if [ "$r" = "$EXPECTED" ]; then ok "T1 a rider sees only vehicles of approved, recently connected, real drivers"
  else ko "T1 a rider sees only vehicles of approved, recently connected, real drivers" "expected [$EXPECTED], got [$r]"; fi
  r=$(run "$db" "$(AS_RIDER $TEST_RIDER)" | sed "s/^$TEST_RIDER;//"; exit "${PIPESTATUS[0]}") || exit 2
  if [ "$r" = "$EXPECTED" ]; then ok "T2 a test account sees the same picker"
  else ko "T2 a test account sees the same picker" "expected [$EXPECTED], got [$r]"; fi
  r=$(run "$db" "SET ROLE anon; SELECT count(*) FROM public.get_cargo_vehicle_caps();") || exit 2
  if echo "$r" | grep -q "permission denied"; then ok "T3 anon cannot call it"; else ko "T3 anon cannot call it" "$r"; fi
  # A driver who reconnects after 60 days counts again (the window moves with the heartbeat).
  run "$db" "UPDATE driver_profiles SET last_heartbeat_at = now() WHERE id = $(D 5);" >/dev/null || exit 2
  r=$(run "$db" "$(AS_RIDER $REAL_RIDER)" | sed "s/^$REAL_RIDER;//"; exit "${PIPESTATUS[0]}") || exit 2
  if [ "$r" = "triciclo|1500|250|150|150|{appliances}|2;moto|50|40|30|30|{documents,food,fragile}|2" ]; then ok "T4 a driver who reconnects counts again"
  else ko "T4 a driver who reconnects counts again" "got [$r]"; fi
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S0 the scaffold carries prod's live body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'get_cargo_vehicle_caps'" "$LIVE_MD5"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the new body, still SECURITY DEFINER and STABLE" \
      "SELECT md5(prosrc) || '/' || prosecdef || '/' || provolatile::text FROM pg_proc WHERE proname = 'get_cargo_vehicle_caps'" "$NEW_MD5/true/s"
  val "M3 the grants did not change" \
      "SELECT has_function_privilege('anon', 'public.get_cargo_vehicle_caps()', 'EXECUTE') || '/' || has_function_privilege('authenticated', 'public.get_cargo_vehicle_caps()', 'EXECUTE')" "false/true"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'get_cargo_vehicle_caps'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proof =="
  fresh ${DB}n || { echo "scaffold failed" >&2; exit 2; }
  run ${DB}n "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_cargo_vehicle_caps()'::regprocedure), 'No plate, photo or driver id.', 'No plate, photo or driver id. Someone else.'); END \$m\$;" >/dev/null || exit 2
  r=$(apply_err ${DB}n "$MIG") || exit 2
  if echo "$r" | grep -q "unknown body"; then ok "N1 an unknown body stops the migration"; else ko "N1 an unknown body stops the migration" "$r"; fi
  val "N1 and leaves that body" "SELECT position('Someone else' IN prosrc) > 0 FROM pg_proc WHERE proname = 'get_cargo_vehicle_caps'" "t" ${DB}n
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
