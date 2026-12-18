#!/usr/bin/env bash
# Rehearsal runner for migration 00791 (local Postgres 16, no Supabase stack needed).
#   supabase/tests/00791/run.sh none -> scaffold + 00601 + tests (RED: the function does not exist)
#   supabase/tests/00791/run.sh supabase/migrations/00791_submit_corporate_client_request.sql
#                                    -> scaffold + 00601 + migration x2 (idempotency) + tests (GREEN)
# Reuses supabase/tests/00601/scaffold.sql and migration 00601, then adds
# scaffold-extra.sql (the UPDATE side of corporate_accounts).
# Cluster setup: same as supabase/tests/00601/run.sh (port 5433, user pgtest).
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../../.." && pwd)"
MIG="${1:-none}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN="-h 127.0.0.1 -p ${PGPORT:-5433} -U pgtest"
DB=pr791
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
check_sql(){ local name="$1" rc; shift
  CHECK_OUT=$("$@" 2>&1; rc=$?; printf '\001'; exit "$rc"); rc=$?
  CHECK_OUT=${CHECK_OUT%$'\001'}
  if [ "$rc" -eq 2 ] || [ "$rc" -ge 126 ]; then
    echo "could not run check $name (psql exited $rc)" >&2; exit 2
  fi
  CHECK_RC=$rc
}
q(){ local r; check_sql "$1" $P -c "$2"; r=$(printf '%s' "$CHECK_OUT" | tr -d '\n\r'); if [ "$r" = "t" ]; then ok "$1"; else ko "$1" "got [$r]"; fi; }
expect_ok(){ local r; check_sql "$1" $P -c "$2"; r=$CHECK_OUT; if [ "$CHECK_RC" -eq 0 ]; then ok "$1"; else ko "$1" "$(echo "$r" | head -2 | tr '\n' ' ')"; fi; }
expect_err(){ local r; check_sql "$1" $P -c "$2"; r=$CHECK_OUT; if [ "$CHECK_RC" -eq 0 ]; then ko "$1" "expected error, succeeded with [$r]"; elif echo "$r" | grep -q "$3"; then ok "$1"; else ko "$1" "wrong error: $(echo "$r" | head -2 | tr '\n' ' ')"; fi; }
as_user(){ printf "SET ROLE authenticated; SET request.jwt.claim.sub = '%s'; %s" "$1" "$2"; }
as_anon(){ printf "SET ROLE anon; %s" "$1"; }

ALICE='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'   # customer
BOB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'     # customer
CAROL='cccccccc-cccc-4ccc-8ccc-cccccccccccc'   # admin
FN="public.submit_corporate_client_request(text,text,text,text,time without time zone,time without time zone,jsonb)"
REQ="'{\"sector\":\"salud\",\"comments\":\"hola\"}'::jsonb"
CALL="submit_corporate_client_request('Acme', '+5351111111', NULL, NULL, '08:00', '18:00', $REQ)"

echo "== reset database =="
$BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" >/dev/null 2>&1 || { echo "could not create rehearsal database" >&2; exit 2; }
$P -f "$ROOT/supabase/tests/00601/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
$P -f "$ROOT/supabase/migrations/00601_register_corporate_account.sql" >/dev/null || { echo "00601 failed" >&2; exit 2; }
$P -f "$DIR/scaffold-extra.sql" >/dev/null || { echo "scaffold-extra failed" >&2; exit 2; }

if [ "$MIG" != "none" ]; then
  echo "== apply migration (1st, search_path = '') =="; $P -c "SET search_path = ''" -f "$MIG" >/dev/null || { echo "migration failed"; exit 1; }
  echo "== apply migration (2nd, idempotency) =="; $P -c "SET search_path = ''" -f "$MIG" >/dev/null || { echo "migration NOT idempotent"; exit 1; }
fi

echo "== tests =="
# --- P. privileges ---
q "P1 the function exists, SECURITY DEFINER" "SELECT coalesce((SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('$FN')), false)"
q "P2 anon cannot execute it" "SELECT to_regprocedure('$FN') IS NOT NULL AND NOT has_function_privilege('anon', '$FN', 'EXECUTE')"
q "P3 authenticated can execute it" "SELECT to_regprocedure('$FN') IS NOT NULL AND has_function_privilege('authenticated', '$FN', 'EXECUTE')"
expect_err "P4 anon calling it is denied, nothing created" "$(as_anon "SELECT $CALL")" "permission denied"
expect_err "P5 no JWT (service or cron context) is refused" "SELECT $CALL" "session_mismatch"
q "P6 nothing exists after the refused calls" "SELECT NOT EXISTS (SELECT 1 FROM corporate_accounts)"

# --- R. a customer submits a request ---
q "R1 Alice submits and gets her account back with the hours" \
  "$(as_user $ALICE "SELECT r->>'created_by' = '$ALICE' AND r->>'allowed_hours_start' = '08:00:00' AND r->>'allowed_hours_end' = '18:00:00' AND r->>'status' = 'pending' FROM (SELECT $CALL AS r) s")"
q "R2 exactly one pending account, its hours stored" \
  "SELECT count(*) = 1 AND bool_and(status = 'pending' AND allowed_hours_start = '08:00' AND allowed_hours_end = '18:00' AND NOT is_fleet_owner) FROM corporate_accounts WHERE created_by = '$ALICE'"
q "R3 the request data is not stored for a non-admin (protect trigger, as before 00791)" \
  "SELECT suspended_reason IS NULL FROM corporate_accounts WHERE created_by = '$ALICE'"
q "R4 one admin row and one corporate_cash wallet for Alice" \
  "SELECT (SELECT count(*) FROM corporate_employees WHERE user_id = '$ALICE' AND role = 'admin') = 1 AND (SELECT count(*) FROM wallet_accounts WHERE user_id = '$ALICE' AND account_type = 'corporate_cash') = 1"
expect_err "R5 a request that is not a JSON object is refused" "$(as_user $ALICE "SELECT submit_corporate_client_request('Acme', '+5351111111', NULL, NULL, NULL, NULL, '[1]'::jsonb)")" "corporate_request_invalid"
q "R6 ...and created nothing" "SELECT count(*) = 1 FROM corporate_accounts WHERE created_by = '$ALICE'"
q "R7 an admin submitting keeps the request data in the client's shape" \
  "$(as_user $CAROL "SELECT (r->>'suspended_reason')::jsonb = jsonb_build_object('request', $REQ) FROM (SELECT $CALL AS r) s")"

# --- A. atomicity: the details step fails, nothing of the call may remain ---
# A CHECK that rejects hours on Bob's accounts only: the INSERT (no hours) passes,
# the UPDATE fails. NOT VALID so it applies to new writes only.
expect_err "A1 a failing details step fails the whole call" "BEGIN;
ALTER TABLE public.corporate_accounts ADD CONSTRAINT zz_no_hours_for_bob
  CHECK (created_by IS DISTINCT FROM '$BOB' OR allowed_hours_start IS NULL) NOT VALID;
$(as_user $BOB "SELECT $CALL;")
COMMIT;" "zz_no_hours_for_bob"
q "A2 ...and left no account, admin row or wallet for Bob" \
  "SELECT NOT EXISTS (SELECT 1 FROM corporate_accounts WHERE created_by = '$BOB') AND NOT EXISTS (SELECT 1 FROM corporate_employees WHERE user_id = '$BOB') AND NOT EXISTS (SELECT 1 FROM wallet_accounts WHERE user_id = '$BOB')"
# Zero rows updated: a BEFORE UPDATE trigger that skips Bob's row.
expect_err "A3 an UPDATE that touches no row fails the whole call" "BEGIN;
CREATE FUNCTION public.zz_skip_bob() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN IF NEW.created_by = '$BOB' THEN RETURN NULL; END IF; RETURN NEW; END \$\$;
CREATE TRIGGER zz_skip_bob BEFORE UPDATE ON public.corporate_accounts FOR EACH ROW EXECUTE FUNCTION public.zz_skip_bob();
$(as_user $BOB "SELECT $CALL;")
COMMIT;" "corporate_request_details_not_saved"
q "A4 ...and left nothing for Bob, the sabotage rolled back with it" \
  "SELECT NOT EXISTS (SELECT 1 FROM corporate_accounts WHERE created_by = '$BOB') AND NOT EXISTS (SELECT 1 FROM wallet_accounts WHERE user_id = '$BOB') AND to_regproc('public.zz_skip_bob') IS NULL"
expect_ok "A5 Bob retries after the failure and gets one account" "$(as_user $BOB "SELECT $CALL")"
q "A6 Bob has exactly one account, one admin row, one wallet" \
  "SELECT (SELECT count(*) FROM corporate_accounts WHERE created_by = '$BOB') = 1 AND (SELECT count(*) FROM corporate_employees WHERE user_id = '$BOB') = 1 AND (SELECT count(*) FROM wallet_accounts WHERE user_id = '$BOB' AND account_type = 'corporate_cash') = 1"

# --- X. one user cannot write another user's account ---
q "X1 Bob's call left Alice's account untouched" \
  "SELECT count(*) = 1 AND bool_and(name = 'Acme' AND allowed_hours_start = '08:00') FROM corporate_accounts WHERE created_by = '$ALICE'"
q "X2 the function takes no creator or account id" \
  "SELECT NOT EXISTS (SELECT 1 FROM unnest((SELECT proargnames FROM pg_proc WHERE oid = to_regprocedure('$FN'))) a WHERE a IN ('p_created_by','p_account_id','p_status','p_id')) AND to_regprocedure('$FN') IS NOT NULL"
q "X3 a second request by Alice is a second account, as a deliberate new request" \
  "$(as_user $ALICE "SELECT ($CALL->>'created_by') = '$ALICE'") "
q "X4 ...still one corporate_cash wallet for Alice" "SELECT count(*) = 1 FROM wallet_accounts WHERE user_id = '$ALICE' AND account_type = 'corporate_cash'"

# --- G. the migration's own checks, seen failing ---
mutant(){
  local db=pr791g mig out
  mig=$(mktemp); sed "$2" "$MIG" > "$mig"
  if cmp -s "$mig" "$MIG"; then ko "$1" "the edit did not change the migration"; rm -f "$mig"; return; fi
  $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" >/dev/null 2>&1 || { echo "could not create rehearsal database" >&2; exit 2; }
  $BIN/psql $CONN -d $db -qAt -v ON_ERROR_STOP=1 -f "$ROOT/supabase/tests/00601/scaffold.sql" -f "$ROOT/supabase/migrations/00601_register_corporate_account.sql" -f "$DIR/scaffold-extra.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  check_sql "negative proof" $BIN/psql $CONN -d $db -qAt -v ON_ERROR_STOP=1 -c "SET search_path = ''" -f "$mig"; out=$CHECK_OUT
  if [ "$CHECK_RC" -eq 0 ]; then ko "$1" "the migration succeeded"
  elif echo "$out" | grep -q "$3"; then ok "$1"
  else ko "$1" "wrong error: $(echo "$out" | grep ERROR | head -1)"; fi
  rm -f "$mig"
  $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $db" >/dev/null 2>&1
}
if [ "$MIG" != "none" ]; then
  mutant "G1 without the REVOKE the migration aborts" '/^REVOKE ALL ON FUNCTION public.submit_corporate_client_request/d' "anon can execute"
  mutant "G2 without SECURITY DEFINER the migration aborts" '/^SECURITY DEFINER$/d' "must be SECURITY DEFINER"
  mutant "G3 without the GRANT the migration aborts" '/^GRANT EXECUTE ON FUNCTION public.submit_corporate_client_request/d' "authenticated cannot execute"
  mutant "G4 without the empty search_path the migration aborts" "/^SET search_path = ''\$/d" "empty search_path"
fi

echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
