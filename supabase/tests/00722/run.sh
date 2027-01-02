#!/usr/bin/env bash
# Rehearsal runner for migration 00722 (TG-9 point 11: the kinds of ride a company pays).
#   supabase/tests/00722/run.sh none
#       -> scaffold (prod's live tg_rides_validate_corporate) + the behaviour checks
#          (RED: the server pays any kind of ride, whatever the company allows)
#   supabase/tests/00722/run.sh supabase/migrations/00722_corporate_allowed_ride_kinds.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proof (GREEN)
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod:
# postgres), with search_path = ''. No PostGIS needed.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00722/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr722}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
LIVE_MD5=1ce7e55f97ad92e5f6e3416e375e374a
NEW_MD5=48e76f032b380bf3fbe8d1814b4adb5c
PASS=0; FAIL=0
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

CREATOR=f1000000-0000-0000-0000-000000000001
EMP=f1000000-0000-0000-0000-000000000002
C(){ echo "a7000000-0000-0000-0000-00000000000$1"; }   # companies
# Company 1 pays only deliveries, 2 only moto rides, 3 everything (empty list), 4 ticked only the
# old "Triciclo Cargo" option.
SEED="TRUNCATE corporate_accounts, corporate_employees, wallet_accounts, corporate_rides, rides;
INSERT INTO corporate_accounts (id, status, created_by, allowed_service_types) VALUES
  ('$(C 1)', 'approved', '$CREATOR', '{mensajeria}'),
  ('$(C 2)', 'approved', '$CREATOR', '{moto_standard}'),
  ('$(C 3)', 'approved', '$CREATOR', '{}'),
  ('$(C 4)', 'approved', '$CREATOR', '{triciclo_cargo}');
INSERT INTO corporate_employees (corporate_account_id, user_id) VALUES ('$(C 1)', '$EMP'), ('$(C 2)', '$EMP'), ('$(C 3)', '$EMP'), ('$(C 4)', '$EMP');
INSERT INTO wallet_accounts (user_id, account_type, balance) VALUES ('$CREATOR', 'corporate_cash', 1000000);"
# Inserts a ride and prints "ok" or "err|<message>|<detail>".
RIDE(){
  echo "DO \$t\$ DECLARE d text; BEGIN
    INSERT INTO public.rides (id, customer_id, service_type, ride_mode, payment_method, corporate_account_id, estimated_fare_cup, estimated_fare_trc)
    VALUES (gen_random_uuid(), '$EMP', '$2', '$3', 'corporate', '$(C $1)', 1000, 1000);
    RAISE NOTICE 'ok';
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL; RAISE NOTICE 'err|%|%', SQLERRM, d; END \$t\$;"; }
NOT_ALLOWED_RIDE="err|La empresa no paga viajes en este tipo de vehículo.|corporate_service_type_not_allowed"
NOT_ALLOWED_DELIVERY="err|La empresa no paga envíos.|corporate_service_type_not_allowed"

checks(){
  local db="$1"
  run "$db" "$SEED" >/dev/null || exit 2
  val "T1 a company that pays only deliveries pays a delivery by moto" "$(RIDE 1 moto_standard cargo)" "ok" "$db"
  val "T1 and a delivery by auto" "$(RIDE 1 auto_standard cargo)" "ok" "$db"
  val "T1 and a ride on the legacy triciclo_cargo slug" "$(RIDE 1 triciclo_cargo passenger)" "ok" "$db"
  val "T2 and refuses a passenger ride by moto" "$(RIDE 1 moto_standard passenger)" "$NOT_ALLOWED_RIDE" "$db"
  val "T3 a company that pays moto rides refuses a delivery by moto" "$(RIDE 2 moto_standard cargo)" "$NOT_ALLOWED_DELIVERY" "$db"
  val "T3 and the legacy triciclo_cargo slug counts as a delivery" "$(RIDE 2 triciclo_cargo passenger)" "$NOT_ALLOWED_DELIVERY" "$db"
  val "T4 and pays a passenger ride by moto" "$(RIDE 2 moto_standard passenger)" "ok" "$db"
  val "T4 and refuses one by auto" "$(RIDE 2 auto_standard passenger)" "$NOT_ALLOWED_RIDE" "$db"
  val "T5 an empty list pays a delivery" "$(RIDE 3 moto_standard cargo)" "ok" "$db"
  val "T5 and any passenger ride" "$(RIDE 3 auto_confort passenger)" "ok" "$db"
  val "T9 a company with only the old Triciclo Cargo option pays a delivery by triciclo" "$(RIDE 4 triciclo_basico cargo)" "ok" "$db"
  val "T9 and one by moto" "$(RIDE 4 moto_standard cargo)" "ok" "$db"
  val "T9 and refuses a passenger ride by triciclo" "$(RIDE 4 triciclo_basico passenger)" "$NOT_ALLOWED_RIDE" "$db"
  # T6: a cash ride moved to company 2 (moto only) as a delivery is refused on the switch.
  run "$db" "INSERT INTO rides (id, customer_id, service_type, ride_mode, estimated_fare_cup) VALUES
    ('c9000000-0000-0000-0000-000000000001', '$EMP', 'moto_standard', 'cargo', 1000)" >/dev/null
  val "T6 switching a delivery to a company that does not pay deliveries is refused" \
      "DO \$t\$ DECLARE d text; BEGIN UPDATE public.rides SET payment_method = 'corporate', corporate_account_id = '$(C 2)'
         WHERE id = 'c9000000-0000-0000-0000-000000000001'; RAISE NOTICE 'ok';
       EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL; RAISE NOTICE 'err|%|%', SQLERRM, d; END \$t\$;" \
      "$NOT_ALLOWED_DELIVERY" "$db"
  # T7: the company narrows its list after a ride started: a higher fare does not stop it.
  run "$db" "UPDATE corporate_accounts SET allowed_service_types = '{auto_standard}' WHERE id = '$(C 3)'" >/dev/null || exit 2
  val "T7 a list edited afterwards does not stop a ride already paid by the company" \
      "DO \$t\$ DECLARE d text; BEGIN UPDATE public.rides SET estimated_fare_trc = 1200, estimated_fare_cup = 1200
         WHERE corporate_account_id = '$(C 3)' AND service_type = 'auto_confort'; RAISE NOTICE 'ok';
       EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL; RAISE NOTICE 'err|%|%', SQLERRM, d; END \$t\$;" "ok" "$db"
  # T8: the money checks still run after the new one.
  run "$db" "UPDATE wallet_accounts SET balance = 0" >/dev/null || exit 2
  val "T8 the company's balance is still checked" "$(RIDE 1 moto_standard cargo)" \
      "err|La empresa no tiene saldo suficiente para este viaje. Pídele a un administrador de la empresa que la recargue.|corporate_insufficient_balance" "$db"
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S0 the scaffold carries prod's live body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_rides_validate_corporate'" "$LIVE_MD5"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 the patched body, still SECURITY DEFINER" \
      "SELECT md5(prosrc) || '/' || prosecdef FROM pg_proc WHERE proname = 'tg_rides_validate_corporate'" "$NEW_MD5/true"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and leaves the same body" "SELECT md5(prosrc) FROM pg_proc WHERE proname = 'tg_rides_validate_corporate'" "$NEW_MD5" ${DB}w
  rm -f "$CRLF"

  echo "== negative proof =="
  fresh ${DB}n || { echo "scaffold failed" >&2; exit 2; }
  run ${DB}n "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_rides_validate_corporate()'::regprocedure), '  RETURN NEW;
END;', '  RETURN NEW; -- someone else
END;'); END \$m\$;" >/dev/null
  r=$(apply_err ${DB}n "$MIG") || exit 2
  if echo "$r" | grep -q "unknown body"; then ok "N1 an unknown body stops the migration"; else ko "N1 an unknown body stops the migration" "$r"; fi
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
