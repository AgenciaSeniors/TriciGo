#!/usr/bin/env bash
# Rehearsal runner for migration 00717 (TG-9: a delivery's recipient phone stored in international form).
#   supabase/tests/00717/run.sh none
#       -> scaffold + the behaviour checks (RED: the phone is stored as typed)
#   supabase/tests/00717/run.sh supabase/migrations/00717_delivery_recipient_phone_e164.sql
#       -> the same + migration x2 (idempotency) + checks + CRLF copy + negative proof (GREEN)
# cases.psv holds the same input/stored pairs as normalizeRecipientPhone's tests in
# packages/utils (the app and the web): the server and the clients store the same thing.
# The migration is applied as tricigo_owner, the scaffold's non-superuser owner (prod:
# postgres), with search_path = ''. No PostGIS needed.
# Other clusters: PGBIN=<dir with psql> PGPORT=<port> PGUSER=<superuser> supabase/tests/00717/run.sh ...
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DB="${PGDB:-pr717}"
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
sql_text(){ printf "'%s'" "${1//\'/\'\'}"; }
RIDE="'11111111-0000-0000-0000-000000000001'"

checks(){
  local db="$1"
  # T1 every case of cases.psv, written by the rider app's role, is stored as the clients store it.
  local n=0 bad=0 input expected got
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    case "$line" in \#*) continue ;; esac
    input="${line%|*}"; expected="${line##*|}"
    n=$((n+1))
    got=$(run "$db" "SET ROLE authenticated; INSERT INTO public.delivery_details (ride_id, recipient_phone) VALUES ($RIDE, $(sql_text "$input")) RETURNING recipient_phone") || exit 2
    if [ "$got" != "$expected" ]; then bad=$((bad+1)); echo "      [$input] stored [$got], expected [$expected]"; fi
  done < "$DIR/cases.psv"
  if [ "$bad" -eq 0 ]; then ok "T1 the $n cases of cases.psv are stored as the clients store them"; else ko "T1 cases.psv" "$bad of $n differ"; fi

  # T2 an empty phone and no phone stay as they are.
  val "T2 an empty phone stays empty" "INSERT INTO public.delivery_details (ride_id, recipient_phone) VALUES ($RIDE, '') RETURNING recipient_phone = ''" "t" "$db"
  val "T2 no phone stays NULL" "INSERT INTO public.delivery_details (ride_id, recipient_phone) VALUES ($RIDE, NULL) RETURNING recipient_phone IS NULL" "t" "$db"

  # T3 changing the phone of a saved row normalizes it.
  val "T3 an update of the phone stores it with +53" \
      "UPDATE public.delivery_details SET recipient_phone = '5222 3344' WHERE recipient_phone = 'Ana' RETURNING recipient_phone" "+5352223344" "$db"
}

echo "== reset database =="
fresh $DB || { echo "scaffold failed" >&2; exit 2; }
# A row saved before the migration, as an installed app saves it today.
run $DB "INSERT INTO public.delivery_details (id, ride_id, recipient_phone) VALUES ('22222222-0000-0000-0000-000000000001', $RIDE, '52223344')" >/dev/null || exit 2
val "S0 the scaffold stores the phone as typed" "SELECT recipient_phone FROM public.delivery_details" "52223344"

if [ "$MIG" != "none" ]; then
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M0 the migration applies" || { ko "M0 the migration applies" "$r"; exit 1; }
  r=$(apply_err $DB "$MIG") || exit 2; [ "$r" = applied ] && ok "M1 the migration re-applies (idempotent)" || ko "M1 the migration re-applies" "$r"
  val "M2 one trigger, before insert or update of the phone" \
      "SELECT count(*) || ':' || bool_and(pg_get_triggerdef(oid) LIKE '%BEFORE INSERT OR UPDATE OF recipient_phone%') FROM pg_trigger WHERE tgrelid = 'public.delivery_details'::regclass AND NOT tgisinternal" "1:true"
  val "M3 the helper is immutable, not SECURITY DEFINER, and authenticated can run it" \
      "SELECT provolatile::text || prosecdef::text || has_function_privilege('authenticated', oid, 'EXECUTE')::text FROM pg_proc WHERE proname = '_normalize_recipient_phone'" "ifalsetrue"
  val "M4 the trigger function is not callable by anon or authenticated" \
      "SELECT has_function_privilege('anon', oid, 'EXECUTE')::text || has_function_privilege('authenticated', oid, 'EXECUTE')::text FROM pg_proc WHERE proname = 'tg_delivery_details_normalize_phone'" "falsefalse"
  val "M5 a row saved before is not touched" "SELECT recipient_phone FROM public.delivery_details WHERE id = '22222222-0000-0000-0000-000000000001'" "52223344"
  val "M5 nor by an update of another column" \
      "UPDATE public.delivery_details SET notes = 'x' WHERE id = '22222222-0000-0000-0000-000000000001' RETURNING recipient_phone" "52223344"
fi

echo "== behaviour =="
checks $DB

if [ "$MIG" != "none" ]; then
  echo "== CRLF copy =="
  BROKEN=""; CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF" "$BROKEN"' EXIT; sed 's/$/\r/' "$MIG" > "$CRLF"
  fresh ${DB}w || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}w "$CRLF") || exit 2
  if [ "$r" = applied ]; then ok "C0 a CRLF copy applies"; else ko "C0 a CRLF copy applies" "$r"; fi
  val "C1 and normalizes the same" "INSERT INTO public.delivery_details (ride_id, recipient_phone) VALUES ($RIDE, '5123 4567') RETURNING recipient_phone" "+5351234567" ${DB}w
  rm -f "$CRLF"

  echo "== negative proof =="
  # A helper that gives the wrong value stops the migration at its self-check.
  BROKEN="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; sed "s/RETURN '+53' || v_national;/RETURN '+5' || v_national;/" "$MIG" > "$BROKEN"
  fresh ${DB}n || { echo "scaffold failed" >&2; exit 2; }
  r=$(apply_err ${DB}n "$BROKEN") || exit 2
  if echo "$r" | grep -q "does not give the expected values"; then ok "N1 a wrong helper stops the migration"; else ko "N1 a wrong helper stops the migration" "$r"; fi
  val "N1 and leaves no trigger" "SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.delivery_details'::regclass AND NOT tgisinternal" "0" ${DB}n
  rm -f "$BROKEN"
fi

echo "== result: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
