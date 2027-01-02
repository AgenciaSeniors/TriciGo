#!/usr/bin/env bash
# Rehearsal runner for migration 00721 (TG-9 point 10: the package on the offer card).
#   supabase/tests/00721/run.sh none
#       -> scaffold + the behaviour checks (RED: there is no way for an offered driver to see the package)
#   supabase/tests/00721/run.sh supabase/migrations/00721_offer_package_summary.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy (GREEN)
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod:
# postgres), with search_path = ''. No PostGIS needed.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00721/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr721}"
AS_OWNER="SET SESSION AUTHORIZATION tricigo_owner; SET search_path = ''"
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

RIDER=c1000000-0000-0000-0000-000000000001
ADMIN=c1000000-0000-0000-0000-000000000002
U(){ echo "c2000000-0000-0000-0000-00000000000$1"; }   # driver users 1..8
P(){ echo "d3000000-0000-0000-0000-00000000000$1"; }   # their driver profiles
R1=e1000000-0000-0000-0000-000000000001   # delivery searching a driver
R2=e1000000-0000-0000-0000-000000000002   # delivery assigned to driver 4
R3=e1000000-0000-0000-0000-000000000003   # passenger ride (with a stray delivery_details row)
# Driver 1: pending offer on R1. Driver 2: expired offer on R1. Driver 3: no offer.
# Driver 4: assigned to R2. Driver 5: pending offer on the passenger ride R3.
# Driver 6: offer on R1 that became superseded when another driver accepted.
# Driver 7: offer on R1 still 'pending' but past its expiry (the cron has not run yet).
# Driver 8: offer on R1 'pending' with no expiry at all (NULL must deny).
SEED="TRUNCATE users, driver_profiles, rides, ride_offers, delivery_details;
INSERT INTO users (id, role) VALUES ('$RIDER', 'customer'), ('$ADMIN', 'admin'),
  ('$(U 1)', 'driver'), ('$(U 2)', 'driver'), ('$(U 3)', 'driver'), ('$(U 4)', 'driver'), ('$(U 5)', 'driver'), ('$(U 6)', 'driver'), ('$(U 7)', 'driver'), ('$(U 8)', 'driver');
INSERT INTO driver_profiles (id, user_id) VALUES
  ('$(P 1)', '$(U 1)'), ('$(P 2)', '$(U 2)'), ('$(P 3)', '$(U 3)'), ('$(P 4)', '$(U 4)'), ('$(P 5)', '$(U 5)'), ('$(P 6)', '$(U 6)'), ('$(P 7)', '$(U 7)'), ('$(P 8)', '$(U 8)');
INSERT INTO rides (id, customer_id, driver_id, ride_mode) VALUES
  ('$R1', '$RIDER', NULL, 'cargo'), ('$R2', '$RIDER', '$(P 4)', 'cargo'), ('$R3', '$RIDER', NULL, 'passenger');
INSERT INTO ride_offers (ride_id, driver_profile_id, status, expires_at) VALUES
  ('$R1', '$(P 1)', 'pending', now() + interval '1 minute'), ('$R1', '$(P 2)', 'expired', now() - interval '1 minute'),
  ('$R1', '$(P 6)', 'superseded', now() + interval '1 minute'), ('$R3', '$(P 5)', 'pending', now() + interval '1 minute'),
  ('$R1', '$(P 7)', 'pending', now() - interval '1 minute'), ('$R1', '$(P 8)', 'pending', NULL);
INSERT INTO delivery_details (ride_id, package_description, recipient_name, recipient_phone, estimated_weight_kg,
  special_instructions, package_category, package_length_cm, package_width_cm, package_height_cm, client_accompanies, delivery_otp) VALUES
  ('$R1', 'Caja de libros', 'Ana', '+5352223344', 3.5, 'Llamar al llegar', 'paquete_pequeno', 40, 30, 20, false, '1234'),
  ('$R2', 'Pastel', 'Luis', '+5352223355', 2, NULL, 'comida', NULL, NULL, NULL, true, '5678'),
  ('$R3', 'No debería verse', 'Eva', '+5352223366', 1, NULL, 'documentos', NULL, NULL, NULL, false, '0000');"
# concat_ws skips NULLs: a package with no measures prints description|category|weight|accompanies.
AS(){ echo "SET ROLE authenticated; SET request.jwt.claim.sub = '$1';
  SELECT concat_ws('|', package_description, package_category, estimated_weight_kg, package_length_cm,
         package_width_cm, package_height_cm, client_accompanies) FROM public.get_offer_package('$2');"; }
PKG1="Caja de libros|paquete_pequeno|3.5|40|30|20|f"

checks(){
  local db="$1"
  run "$db" "$SEED" >/dev/null || exit 2
  val "T1 a driver with a pending offer sees the package" "$(AS $(U 1) $R1)" "$PKG1" "$db"
  val "T2 and never the recipient, the code, the photos or the instructions" \
      "SELECT count(*) FROM unnest((SELECT proargnames FROM pg_proc WHERE proname = 'get_offer_package')) AS a(n)
       WHERE n ~ '(recipient|otp|photo|instructions|phone)'" "0" "$db"
  val "T3 an expired offer shows nothing" "$(AS $(U 2) $R1)" "" "$db"
  val "T4 a driver with no offer sees nothing" "$(AS $(U 3) $R1)" "" "$db"
  val "T5 the assigned driver sees the package" "$(AS $(U 4) $R2)" "Pastel|comida|2|t" "$db"
  val "T6 an admin sees the package" "$(AS $ADMIN $R1)" "$PKG1" "$db"
  val "T7 the rider gets nothing here (they use get_delivery_details_for_ride)" "$(AS $RIDER $R1)" "" "$db"
  val "T8 a passenger ride answers nothing, even with a pending offer" "$(AS $(U 5) $R3)" "" "$db"
  val "T9 a superseded offer shows nothing" "$(AS $(U 6) $R1)" "" "$db"
  val "T12 a pending offer past its expiry shows nothing (before the cron marks it expired)" "$(AS $(U 7) $R1)" "" "$db"
  val "T13 a pending offer with no expiry shows nothing" "$(AS $(U 8) $R1)" "" "$db"
  val "T10 no JWT shows nothing" "SET ROLE authenticated; SELECT count(*) FROM public.get_offer_package('$R1');" "0" "$db"
  local r; r=$(run "$db" "SET ROLE anon; SELECT count(*) FROM public.get_offer_package('$R1');") || exit 2
  if echo "$r" | grep -q "permission denied"; then ok "T11 anon cannot call it"; else ko "T11 anon cannot call it" "$r"; fi
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
val "S0 the scaffold has no get_offer_package yet" "SELECT count(*) FROM pg_proc WHERE proname = 'get_offer_package'" "0"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 SECURITY DEFINER, STABLE, owned by the owner" \
      "SELECT prosecdef::text || '/' || provolatile::text || '/' || pg_get_userbyid(proowner) FROM pg_proc WHERE proname = 'get_offer_package'" \
      "true/s/tricigo_owner"
  val "M3 only authenticated and service_role can run it" \
      "SELECT has_function_privilege('anon', 'public.get_offer_package(uuid)', 'EXECUTE') || '/' ||
              has_function_privilege('authenticated', 'public.get_offer_package(uuid)', 'EXECUTE') || '/' ||
              has_function_privilege('service_role', 'public.get_offer_package(uuid)', 'EXECUTE')" "false/true/true"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  run ${DB}w "$SEED" >/dev/null || exit 2
  val "C1 and answers the same" "$(AS $(U 1) $R1)" "$PKG1" ${DB}w
  rm -f "$CRLF"
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
