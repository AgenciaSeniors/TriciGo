#!/usr/bin/env bash
# Rehearsal of 00786 (TG-152 release A), from supabase/tests/_template. scaffold.sql holds the live
# objects the migration reads or changes; tests.sql records the checks that do not hold in
# rehearsal._t_fail. After GREEN this script also runs the races the plan lists, with two real
# sessions (mocks cannot prove locking), a CRLF copy and negative checks of the migration's checks.
#   supabase/tests/00786/run.sh none                         -> scaffold + tests: must FAIL (exit 1)
#   supabase/tests/00786/run.sh supabase/migrations/<file>   -> scaffold + migration twice + tests + races: must PASS
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
run_tests() {
  local rc=0
  db -f "$DIR/tests.sql" >/dev/null || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { echo "could not run tests.sql (psql exited $rc)" >&2; exit 2; }
  return "$rc"
}
fail() { db -c "INSERT INTO rehearsal._t_fail VALUES ($(printf "'%s'" "${1//\'/\'\'}"), NULL)" >/dev/null; }

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
       GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail"; exit 2; }

if [ "$MIG" != none ]; then
  for pass in 1 2; do
    db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass $pass)"; exit 1; }
  done
fi

run_tests || { echo "FAIL tests.sql raised an error"; exit 1; }

if [ "$MIG" != none ]; then
  # ── Races, each with two sessions. `sv` runs one statement as service_role. ──
  sv() { db -c "SET ROLE service_role; $1"; }
  seed() { db -c "SELECT rehearsal.seed('$1', '$2', interval '$3', true)"; }

  # R1 two claims of the same code at once: exactly one winner, the loser gets no code.
  id=$(seed +5358881001 004219 '1 minute')
  ( sv "BEGIN; SELECT public.sms_otp_claim_repeat('$id', '+5358881001', 'manual', 'digits', NULL, NULL, NULL, 600, false)->>'status'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r1a" ) &
  sleep 0.3
  sv "SELECT public.sms_otp_claim_repeat('$id', '+5358881001', 'd7_failure', 'digits', NULL, 'x', ARRAY['insufficient_credit'], 600, false)::text" > "$DIR/.r1b"
  wait
  grep -q '^claimed$' "$DIR/.r1a" || fail "R1 the first session claims ($(tr '\n' ' ' < "$DIR/.r1a"))"
  grep -q '"status": "spent"' "$DIR/.r1b" && ! grep -q '"code"' "$DIR/.r1b" || fail "R1 the second session, started while the first held the lock, is spent with no code ($(cat "$DIR/.r1b"))"
  attempts=$(db -c "SELECT attempts FROM public.otp_codes WHERE id = '$id'")
  [ "$attempts" = 1 ] || fail "R1 attempts unchanged ($attempts)"

  # R2 a verification holding the row lock commits first: the claim sees verified.
  id=$(seed +5358881002 004219 '1 minute')
  ( sv "BEGIN; SELECT public.verify_cuba_otp('+5358881002', '004219')->>'ok'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r2a" ) &
  sleep 0.3
  sv "SELECT public.sms_otp_claim_repeat('$id', '+5358881002', 'manual', 'digits', NULL, NULL, NULL, 600, false)::text" > "$DIR/.r2b"
  wait
  grep -q '"status": "verified"' "$DIR/.r2b" || fail "R2 a claim waiting on a verification sees it verified ($(cat "$DIR/.r2b"))"

  # R3 a replacement (new issuance, previous expired) commits first: the old code is never returned.
  id=$(seed +5358881003 004219 '1 minute')
  ( sv "BEGIN; SELECT public.sms_otp_issue('+5358881003', '815302', 600, true, gen_random_uuid())->>'id'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r3a" ) &
  sleep 0.3
  sv "SELECT public.sms_otp_claim_repeat('$id', '+5358881003', 'manual', 'digits', NULL, NULL, NULL, 600, false)::text" > "$DIR/.r3b"
  wait
  grep -q '"status": "superseded"' "$DIR/.r3b" && ! grep -q '004219' "$DIR/.r3b" || fail "R3 a claim after a replacement is superseded ($(cat "$DIR/.r3b"))"

  # R4 a claim commits first, then the replacement: the claim won, the new row is the newest.
  id=$(seed +5358881004 004219 '1 minute')
  ( sv "BEGIN; SELECT public.sms_otp_claim_repeat('$id', '+5358881004', 'manual', 'digits', NULL, NULL, NULL, 600, false)->>'status'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r4a" ) &
  sleep 0.3
  sv "SELECT public.sms_otp_issue('+5358881004', '815302', 600, true, gen_random_uuid())->>'expired_previous'" > "$DIR/.r4b"
  wait
  grep -q '^claimed$' "$DIR/.r4a" && grep -q '^1$' "$DIR/.r4b" || fail "R4 claim then replacement in order ($(tr '\n' ' ' < "$DIR/.r4a") / $(cat "$DIR/.r4b"))"

  # R5 receipt and sender in both orders, concurrently: one row, linked, failure preserved.
  id=$(seed +5358881005 004219 '0 seconds')
  ( sv "BEGIN; SELECT public.sms_delivery_merge_d7_receipt('r5', 'insufficient_credit', '5358881005', NULL, NULL, NULL, '{}'::jsonb)->>'result'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r5a" ) &
  sleep 0.3
  sv "SELECT public.sms_delivery_record_send('d7', 'r5', '+5358881005', NULL, 'otp', '$id', 'first', NULL, '{}'::jsonb)->>'result'" > "$DIR/.r5b"
  wait
  row=$(db -c "SELECT count(*) || ':' || max(status) || ':' || bool_and(otp_id = '$id') FROM public.sms_deliveries WHERE request_id = 'r5'")
  [ "$row" = "1:insufficient_credit:true" ] && grep -q '^bound$' "$DIR/.r5b" || fail "R5 receipt first, sender second ($row / $(cat "$DIR/.r5b"))"
  id=$(seed +5358881006 004219 '0 seconds')
  ( sv "BEGIN; SELECT public.sms_delivery_record_send('d7', 'r6', '+5358881006', NULL, 'otp', '$id', 'first', NULL, '{}'::jsonb)->>'result'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r6a" ) &
  sleep 0.3
  sv "SELECT public.sms_delivery_merge_d7_receipt('r6', 'insufficient_credit', '5358881006', NULL, NULL, NULL, '{}'::jsonb)::text" > "$DIR/.r6b"
  wait
  row=$(db -c "SELECT count(*) || ':' || max(status) || ':' || bool_and(otp_id = '$id') FROM public.sms_deliveries WHERE request_id = 'r6'")
  [ "$row" = "1:insufficient_credit:true" ] && grep -q "\"otp_id\": \"$id\"" "$DIR/.r6b" || fail "R6 sender first, receipt second sees the link ($row / $(cat "$DIR/.r6b"))"

  # R7 twenty concurrent recoveries of the same failure: one claim.
  id=$(seed +5358881007 004219 '10 seconds')
  sv "SELECT public.sms_delivery_record_send('d7', 'r7', '+5358881007', NULL, 'otp', '$id', 'first', NULL, '{}'::jsonb); SELECT public.sms_delivery_merge_d7_receipt('r7', 'insufficient_credit', NULL, NULL, NULL, NULL, '{}'::jsonb);" >/dev/null
  for i in $(seq 1 20); do
    ( sv "SELECT public.sms_otp_claim_repeat('$id', '+5358881007', 'd7_failure', 'digits', NULL, 'r7', ARRAY['insufficient_credit'], 600, false)->>'status'" > "$DIR/.r7_$i" ) &
  done
  wait
  won=$(cat "$DIR"/.r7_* | grep -c '^claimed$')
  [ "$won" = 1 ] || fail "R7 twenty concurrent recoveries claim once ($won)"
  rm -f "$DIR"/.r[0-9]*

  # R8 round 2: sms_otp_issue still in flight when the EF's degraded insert of the same id runs.
  # The insert waits on the key and fails; one row, tracked (the function's).
  nid=$(db -c "SELECT gen_random_uuid()")
  ( sv "BEGIN; SELECT public.sms_otp_issue('+5358881008', '004219', 600, false, '$nid')->>'id'; SELECT pg_sleep(1); COMMIT;" > "$DIR/.r8a" ) &
  sleep 0.3
  sv "INSERT INTO public.otp_codes (id, phone, code, expires_at) VALUES ('$nid', '+5358881008', '004219', now() + interval '10 minutes')" > "$DIR/.r8b" 2>&1
  wait
  row=$(db -c "SELECT count(*) || ':' || bool_and(dispatch_tracked) FROM public.otp_codes WHERE phone = '+5358881008'")
  grep -q "^$nid\$" "$DIR/.r8a" && grep -q 'duplicate key' "$DIR/.r8b" && [ "$row" = "1:true" ] \
    || fail "R8 a late function then the degraded insert keep one row ($row / $(tr '\n' ' ' < "$DIR/.r8b"))"

  # R9 the degraded insert commits first; the late function fails on the key and its expire of
  # the previous code rolls back. One row for the new id, the previous code untouched by it.
  id=$(seed +5358881009 111111 '1 minute')
  nid=$(db -c "SELECT gen_random_uuid()")
  ( sv "BEGIN; INSERT INTO public.otp_codes (id, phone, code, expires_at) VALUES ('$nid', '+5358881009', '815302', now() + interval '10 minutes'); SELECT pg_sleep(1); COMMIT;" > "$DIR/.r9a" ) &
  sleep 0.3
  sv "SELECT public.sms_otp_issue('+5358881009', '815302', 600, true, '$nid')->>'id'" > "$DIR/.r9b" 2>&1
  wait
  row=$(db -c "SELECT (SELECT count(*) FROM public.otp_codes WHERE id = '$nid') || ':' || (SELECT expires_at > now() FROM public.otp_codes WHERE id = '$id')")
  grep -q 'duplicate key' "$DIR/.r9b" && [ "$row" = "1:true" ] \
    || fail "R9 the degraded insert then a late function: the function rolls back ($row / $(tr '\n' ' ' < "$DIR/.r9b"))"
  rm -f "$DIR"/.r[0-9]*

  # ── N1 a CRLF copy (pasted from Windows) applies on a fresh database and passes its checks. ──
  NEG="${DB}_neg"
  neg() { "$BIN/psql" "${CONN[@]}" -d "$NEG" -qAt -v ON_ERROR_STOP=1 "$@"; }
  fresh() {
    "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
      -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" -c "CREATE DATABASE \"$NEG\"" >/dev/null || { echo "could not create $NEG"; exit 2; }
    neg -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed ($NEG)"; exit 2; }
  }
  fresh
  CRLF="$(mktemp)"; sed 's/$/\r/' "$MIG" > "$CRLF"
  neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$CRLF" >/dev/null 2>&1 || fail "N1 a CRLF copy applies"
  rm -f "$CRLF"
  # N2 the checks stop a copy that leaves a function open to authenticated.
  fresh
  OPEN="$(mktemp)"
  sed 's/^    EXECUTE format(.REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated., v_sig);$/    NULL;/' "$MIG" > "$OPEN"
  if cmp -s "$MIG" "$OPEN"; then fail "N2 could not build the copy without REVOKE"
  elif neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$OPEN" >/dev/null 2>&1; then fail "N2 the checks stop functions open to clients"; fi
  rm -f "$OPEN"
  # N3 the checks stop a verify_cuba_otp that is not the body the migration assumes.
  fresh
  neg -c "SET ROLE postgres; CREATE OR REPLACE FUNCTION public.verify_cuba_otp(p_phone text, p_code text) RETURNS jsonb LANGUAGE sql AS \$f\$ SELECT '{}'::jsonb \$f\$" >/dev/null || { echo "could not alter verify_cuba_otp ($NEG)"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1; then fail "N3 the checks stop an unknown verify_cuba_otp"; fi
  # N4 the guard refuses a function of these names with a body it does not know.
  fresh
  neg -c "SET ROLE postgres; CREATE FUNCTION public.sms_otp_claim_fallback(p_otp_id uuid, p_phone text, p_target text) RETURNS jsonb LANGUAGE sql AS \$f\$ SELECT '{\"status\":\"claimed\"}'::jsonb \$f\$" >/dev/null || { echo "could not plant the function ($NEG)"; exit 2; }
  if neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1; then fail "N4 the guard refuses an unknown body"; fi
  # N5 a switch turned on before the migration stays on.
  fresh
  neg -c "INSERT INTO public.platform_config VALUES ('sms_otp_d7_recovery', 'true'::jsonb)" >/dev/null || { echo "could not plant the switch ($NEG)"; exit 2; }
  neg -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" >/dev/null 2>&1 || fail "N5 the migration applies with a switch already set"
  [ "$(neg -c "SELECT value FROM public.platform_config WHERE key = 'sms_otp_d7_recovery'")" = "true" ] || fail "N5 a switch set before the migration is kept"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$NEG\" WITH (FORCE)" >/dev/null 2>&1
fi

fails=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || { echo "could not read rehearsal._t_fail"; exit 2; }
fails=${fails//$'\r'/}
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
if [ -n "$fails" ]; then
  while IFS= read -r line; do echo "FAIL $line"; done <<< "$fails"
  exit 1
fi
echo "PASS"
