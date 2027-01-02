#!/usr/bin/env bash
# Rehearsal of 00831 (a ride keeps its shared link when it ends). tests.sql completes rides with
# production's complete_ride_and_pay and records what does not hold in rehearsal._t_fail; the money part
# charges each ride twice, with the body before (undone) and with this one, and compares every row.
#   supabase/tests/00831/run.sh none                                                          -> must FAIL (exit 1)
#   supabase/tests/00831/run.sh supabase/migrations/00831_shared_link_survives_the_end.sql    -> must PASS, with
#     negative proofs: a CRLF copy leaves the same bodies; an unknown body, a wrong grant or a lost
#     SECURITY DEFINER stops the migration; and each change of the finished functions fails its own test,
#     one of them in every branch of the charge. The money part serves the next change of that function.
#     Two sessions: "Dejar de compartir" that crosses with the end stays closed, whoever gets there first.
#     And the double-entry checks of supabase/money-health-check.sql, over the rides charged here.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$TMP"' EXIT
ERR="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }
bad=0
stop() { echo "$*" >&2; exit 2; }
on() { local d="$1"; shift; "$BIN/psql" "${CONN[@]}" -d "$d" -qAt -v ON_ERROR_STOP=1 "$@"; }
drop() { "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$1\" WITH (FORCE)" >/dev/null 2>&1; }
trap 'rm -f "$TMP" "$ERR"; drop "$DB"; drop "${DB}_t"' EXIT
new_db() {
  drop "$1"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$1\"" >/dev/null || stop "could not create $1"
  on "$1" -f "$DIR/scaffold.sql" >/dev/null || stop "scaffold failed"
  on "$1" -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
     GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || stop "could not create rehearsal._t_fail"
}
# As postgres, the scaffold's owner, which is not a superuser (as in production), in one transaction.
# psql exits 3 when the migration raised an error; any other failure is of the connection or of the machine.
migrate() {
  local rc=0
  on "$1" -1 -c "SET SESSION AUTHORIZATION postgres" -f "$2" >/dev/null 2>"$ERR" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$ERR" >&2; stop "could not apply $(basename "$2") (psql exited $rc)"; }
  return "$rc"
}
# What the two functions are on a database, in $now.
bodies() { now=$(on "$1" -c "$BODIES") || stop "could not read the bodies"; }
# The failures of tests.sql, in $fails. psql exits 3 when a statement raised an error: that is a result.
tests() {
  local rc=0
  on "$1" -1 -f "$DIR/tests.sql" >/dev/null 2>"$ERR" || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$ERR" >&2; stop "could not run tests.sql (psql exited $rc)"; }
  if [ "$rc" -eq 3 ]; then fails="tests.sql raised an error: $(grep -m1 ERROR "$ERR")"; return; fi
  fails=$(on "$1" -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY 1") || stop "could not read rehearsal._t_fail"
}
ko() { echo "FAIL $*"; bad=1; }
BODIES="SELECT string_agg(proname || md5(prosrc), ',' ORDER BY proname) FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace AND proname IN ('complete_ride_and_pay', 'set_share_token_expiry')"

new_db "$DB"
if [ "$MIG" != none ]; then
  for pass in 1 2; do migrate "$DB" "$MIG" || { cat "$ERR" >&2; echo "FAIL migration (pass $pass)"; exit 1; }; done
fi
on "$DB" -c "SELECT 1" >/dev/null || stop "the connection was lost"
[ "$MIG" = none ] || { bodies "$DB"; done_bodies=$now; }
tests "$DB"
if [ -n "$fails" ]; then while IFS= read -r line; do ko "$line"; done <<< "$fails"; fi
if [ "$MIG" = none ] || [ "$bad" = 1 ]; then
  [ "$bad" = 0 ] && echo PASS
  exit "$bad"
fi
echo "PASS the migration, applied twice"

# ── A copy with Windows line ends, and databases it does not touch ──
T="${DB}_t"
new_db "$T"
sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP"
migrate "$T" "$TMP" || { cat "$ERR" >&2; ko "a CRLF copy does not apply"; }
bodies "$T"; [ "$now" = "$done_bodies" ] && echo "PASS a CRLF copy" || ko "a CRLF copy leaves other bodies"
refuses() {  # what, the statement that breaks it, the message
  new_db "$T"
  on "$T" -c "$2" >/dev/null || stop "could not break: $1"
  local before rc=0; bodies "$T"; before=$now
  migrate "$T" "$MIG" || rc=$?; bodies "$T"
  if [ "$rc" = 0 ]; then ko "$1 does not stop the migration"
  elif ! grep -q "$3" "$ERR"; then cat "$ERR" >&2; ko "$1 stops it for another reason"
  elif [ "$now" != "$before" ]; then ko "$1: the refused migration left something behind"
  else echo "PASS $1 stops the migration"; fi
}
edit() {  # function, text, the one that replaces it, which time it appears (the first)
  echo "DO \$d\$ DECLARE d text; n text; BEGIN SELECT pg_get_functiondef('public.$1'::regprocedure) INTO d;
        n := regexp_replace(d, '***=' || \$a\$$2\$a\$, \$b\$$3\$b\$, 1, ${4:-1});
        IF n = d THEN RAISE EXCEPTION 'nothing to change'; END IF; EXECUTE n; END \$d\$"
}
CRP='complete_ride_and_pay(uuid,uuid,integer,integer)'
refuses "another body of the charge" "$(edit "$CRP" 'v_share_token TEXT;' 'v_share_token TEXT;  -- another change')" "complete_ride_and_pay has an unknown body"
refuses "another body of the 48 hours" "$(edit 'set_share_token_expiry()' "'48 hours'" "'24 hours'")" "set_share_token_expiry has an unknown body"
refuses "a charge anybody can call" "GRANT EXECUTE ON FUNCTION public.$CRP TO anon" "wrong grants on complete_ride_and_pay"
refuses "a charge that lost SECURITY DEFINER" "ALTER FUNCTION public.$CRP SECURITY INVOKER" "unexpected function"

# ── Each change of the finished functions fails its own test ──
breaks() {  # what, the test that has to fail, the statement
  new_db "$T"
  migrate "$T" "$MIG" || stop "the migration does not apply on a fresh database"
  on "$T" -c "$3" >/dev/null || stop "could not break: $1"
  tests "$T"
  if grep -q "^$2 " <<< "$fails"; then echo "PASS $1 fails $2"; else ko "$1 does not fail $2 (${fails:-nothing failed})"; fi
}
KEEP='v_share_token := v_ride.share_token;'
breaks "a new link at the end"                L1 "$(edit "$CRP" "$KEEP" "v_share_token := encode(gen_random_bytes(12), 'hex');")"
breaks "a link made when there is none"       C1 "$(edit "$CRP" "$KEEP" "v_share_token := COALESCE(v_ride.share_token, encode(gen_random_bytes(12), 'hex'));")"
breaks "no link at all after the end"         L3 "$(edit "$CRP" "$KEEP" 'v_share_token := NULL;')"
breaks "a link made after the end, for ever"  E1 "$(edit 'set_share_token_expiry()' 'OR NEW.share_token IS DISTINCT FROM OLD.share_token' '')"
breaks "a trigger that only sees the status"  E1 "CREATE OR REPLACE TRIGGER trg_set_share_token_expiry BEFORE UPDATE OF status ON public.rides
                                                   FOR EACH ROW EXECUTE FUNCTION public.set_share_token_expiry()"
breaks "48 hours counted again"               E3 "$(edit 'set_share_token_expiry()' 'OR NEW.share_token IS DISTINCT FROM OLD.share_token)
     AND NEW.share_token IS NOT NULL
     AND NEW.share_token_expires_at IS NULL' 'OR NEW.share_token IS NOT NULL)')"
# The charge, a change in each branch: the comparison has to see them all.
FEE='v_commission_amount := ROUND(v_final_fare * v_commission_rate);'
breaks "one peso more of commission"           "M cash"                       "$(edit "$CRP" "$FEE" "${FEE%;} + 1;" 2)"
breaks "one more from a company"               "M a company at the usual one" "$(edit "$CRP" "$FEE" "${FEE%;} + 1;" 1)"
RIDER='SET balance = balance - v_insurance_premium_trc WHERE id = v_customer_account_id;'
TWICE='SET balance = balance - 2 * v_insurance_premium_trc WHERE id = v_customer_account_id;'
breaks "insurance twice on a split ride"       "M insurance on a split ride"  "$(edit "$CRP" "$RIDER" "$TWICE" 1)"
breaks "insurance twice from the wallet"       "M waiting time and insurance" "$(edit "$CRP" "$RIDER" "$TWICE" 2)"
breaks "insurance twice, half and half"        "M insurance half and half"    "$(edit "$CRP" "$RIDER" "$TWICE" 3)"
breaks "insurance twice in cash"               "M insurance in cash"          "$(edit "$CRP" "${RIDER/customer/driver}" "${TWICE/customer/driver}")"
breaks "a partner discount the driver pays"    "M a partner discount"         "$(edit "$CRP" ' OR COALESCE(v_ride.partner_discount_cup, 0) > 0)' ')')"
breaks "a shared ride the platform pays"       "M a promotion on a shared ride" "$(edit "$CRP" 'v_gross_no_promo := GREATEST(v_fare - COALESCE(v_ride.shared_ride_discount_cup, 0), 0)' 'v_gross_no_promo := v_fare')"
breaks "three times the distance announced"    "M a ride with no estimate"    "$(edit "$CRP" 'v_distance_cap_factor NUMERIC := 1.3' 'v_distance_cap_factor NUMERIC := 3')"
breaks "bad weather for free"                  "M a ride with no estimate"    "$(edit "$CRP" 'ROUND(v_raw_fare * v_surge)' 'ROUND(v_raw_fare)')"
breaks "the trail ignored"                     "M a ride measured by its trail" "$(edit "$CRP" 'p_actual_distance_m := v_server_distance_m;' 'NULL;')"
breaks "the rate of the driver ignored"        "M a rate of the driver"       "$(edit "$CRP" 'COALESCE(v_ride.driver_custom_rate_cup, v_est.per_km_rate' 'COALESCE(v_est.per_km_rate')"
breaks "TropiPay charged as cash"              "M TropiPay, that charges by itself" "$(edit "$CRP" "ELSIF v_payment_method_text = 'tropipay' THEN" 'ELSIF false THEN')"
breaks "a company charged as cash, too"        "M a company with its own commission" "$(edit "$CRP" "ELSIF v_payment_method_text = 'corporate' THEN" 'ELSIF false THEN')"
# 00678: the final snapshot goes in before the ride is completed, or the company is charged without it.
breaks "the final snapshot written too late"   "M a company with its own commission" "DO \$d\$ DECLARE d text; a int; b int; e int; BEGIN
  SELECT pg_get_functiondef('public.$CRP'::regprocedure) INTO d;
  a := strpos(d, '  INSERT INTO ride_pricing_snapshots ('); b := strpos(d, E'  UPDATE rides SET\n    status = ');
  e := b + strpos(substr(d, b), 'WHERE id = p_ride_id;') + length('WHERE id = p_ride_id;');
  IF NOT (0 < a AND a < b AND b < e) THEN RAISE EXCEPTION 'nothing to change'; END IF;
  EXECUTE substr(d, 1, a - 1) || substr(d, b, e - b) || substr(d, a, b - a) || substr(d, e); END \$d\$"

# ── The rider closes the link while the driver ends the ride ──
# The first session writes and keeps its transaction open until the second one waits for the row.
crossing() {  # what, first statement, second statement
  new_db "$T"
  migrate "$T" "$MIG" || stop "the migration does not apply on a fresh database"
  sed '/^-- ── L\./,$d' "$DIR/tests.sql" > "$TMP"
  on "$T" -f "$TMP" -c "SELECT rehearsal.start('01')" >/dev/null || stop "could not start the ride"
  on "$T" -c "BEGIN" -c "$2" -c "DO \$w\$ BEGIN FOR i IN 1..200 LOOP
      IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock') THEN RETURN; END IF;
      PERFORM pg_stat_clear_snapshot(); PERFORM pg_sleep(0.05); END LOOP; RAISE EXCEPTION 'nobody waited'; END \$w\$" -c "COMMIT" >/dev/null 2>"$ERR" &
  local first=$!
  for _ in $(seq 100); do
    [ "$(on "$T" -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND query LIKE 'DO %'")" != 0 ] && break; sleep 0.05
  done
  on "$T" -c "$3" >/dev/null || stop "the second session failed"
  wait "$first" || { cat "$ERR" >&2; stop "the two sessions did not cross"; }
  local link; link=$(on "$T" -c "SELECT rehearsal.link('01')")
  [ "$link" = "completed no link no end" ] && echo "PASS $1" || ko "$1: $link"
}
crossing "a link closed just before the end stays closed" "SELECT rehearsal.stop_sharing('01')" "SELECT rehearsal.complete('01')"
crossing "a link closed just after the end stays closed"  "SELECT rehearsal.complete('01')" "SELECT rehearsal.stop_sharing('01')"

# ── supabase/money-health-check.sql, 10 and 10b, over the rides charged above ──
# A ride that is split, or paid part in cash, is several transactions, and none nets to zero alone. Each statement is undone.
sed -n '/^-- 10) /,/^-- 11) /p' "$DIR/../../money-health-check.sql" > "$TMP"
grep -q UNBALANCED_RIDE "$TMP" && grep -q GLOBAL_LEDGER_IMBALANCE "$TMP" || stop "could not read the money check"
money() {  # what, the statement that breaks the ledger, the checks that have to speak
  local rc=0 out
  out=$(on "$DB" -c BEGIN -c "$2" -f "$TMP" -c ROLLBACK 2>"$ERR") || rc=$?
  [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ] || { cat "$ERR" >&2; stop "could not run the money check (psql exited $rc)"; }
  if [ "$rc" -eq 3 ]; then ko "the money check, $1: $(grep -m1 ERROR "$ERR")"; return; fi
  out=$(cut -d'|' -f1 <<< "$out" | sort | paste -sd' ' -)
  if [ "$out" = "$3" ]; then echo "PASS the money check: $1"; else ko "the money check, $1: ${out:-nothing}, not ${3:-nothing}"; fi
}
ENTRIES="FROM public.ledger_entries WHERE transaction_id IN (SELECT id FROM public.ledger_transactions WHERE idempotency_key ="
PAYER="'ride_split_payment:' || rehearsal.id('16') || ':a0000000-0000-4000-8000-000000000002'"
CREDIT="'ride_driver_credit:' || rehearsal.id('16')"
money "says nothing of the rides as they are charged" "DO \$d\$ BEGIN
  IF (SELECT string_agg(k || n, ' ' ORDER BY k) FROM (SELECT split_part(idempotency_key, ':', 1) AS k, count(*) AS n FROM public.ledger_transactions GROUP BY 1) q
      WHERE k IN ('ride_driver_credit', 'mixed_wallet_debit')) IS DISTINCT FROM 'mixed_wallet_debit3 ride_driver_credit2' THEN RAISE EXCEPTION 'not the rides it needs'; END IF; END \$d\$" ""
money "a payer without the entry"        "DELETE $ENTRIES $PAYER)" "GLOBAL_LEDGER_IMBALANCE UNBALANCED_RIDE UNBALANCED_TXN"
money "a payer missing whole"            "DELETE $ENTRIES $PAYER); DELETE FROM public.ledger_transactions WHERE idempotency_key = $PAYER" "GLOBAL_LEDGER_IMBALANCE UNBALANCED_RIDE"
money "the driver's credit missing"      "DELETE $ENTRIES $CREDIT); DELETE FROM public.ledger_transactions WHERE idempotency_key = $CREDIT" "GLOBAL_LEDGER_IMBALANCE UNBALANCED_RIDE"
money "a mixed ride without the wallet" "DELETE $ENTRIES 'mixed_wallet_debit:' || rehearsal.id('15'))" "GLOBAL_LEDGER_IMBALANCE UNBALANCED_RIDE UNBALANCED_TXN"
money "two split rides that cancel out"  "UPDATE public.ledger_entries e SET amount = amount + CASE WHEN t.reference_id = rehearsal.id('16') THEN 1 ELSE -1 END
  FROM public.ledger_transactions t WHERE t.id = e.transaction_id AND t.idempotency_key LIKE 'ride_split_payment:%:a0000000-0000-4000-8000-000000000002'" "UNBALANCED_RIDE UNBALANCED_RIDE"
money "a ride that is not split, with one leg" "DELETE $ENTRIES 'ride_payment:' || rehearsal.id('12')) AND amount > 0" "UNBALANCED_TXN"

[ "$bad" = 0 ] && echo PASS
exit "$bad"
