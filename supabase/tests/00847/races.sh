# Races of the 00847 rehearsal, with sessions of their own on the migrated database. run.sh sources it.
# Each one starts from: company A with 100,000 at 1,000 CUP per dollar, rides 1 to 4 searching.
again() { fresh; apply "$MIG" || { cat "$TMP/apply.err"; exit 1; }; }
R=99999999-0000-4000-8000-00000000000
open() { echo "SELECT public._business_hold_open('${R}$1', $2)"; }
cancel() { echo "UPDATE public.rides SET status = 'canceled' WHERE id = '${R}$1'"; }
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt "$@" 2>&1; }
# Runs the first statement in a transaction that waits 0.6 s before COMMIT, and the second 0.2 s later.
two() { s_ -c BEGIN -c "$1" -c "SELECT pg_sleep(0.6)" -c COMMIT > "$TMP/one" & sleep 0.2; s_ -c "$2" > "$TMP/two"; wait; }
acc="SELECT string_agg(w.balance || COALESCE('/' || round(w.anchor_usd_cents, 2), ''), '/' ORDER BY w.account_type::text DESC) FROM public.wallet_accounts w WHERE w.corporate_account_id IS NOT NULL"
is() { [ "$2" = "$3" ] && echo "PASS $1" || { echo "FAIL $1: expected [$3], got [$2]"; bad=1; }; }

last_funds() {
  db -c "$(open 3 1000)" >/dev/null  # the reserved account exists: creating it would already make them wait
  two "$(open 1 59000)" "$(open 2 59000)"
  echo "$(grep -c 'no tiene saldo' "$TMP/two") $(db -c "$acc")"
}
# Without the lock the second one passes the check and hits the constraint below it, with no message for a person.
sed 's/ ORDER BY w.id FOR UPDATE;$/;/' "$MIG" > "$TMP/nolock.sql"; fresh; apply "$TMP/nolock.sql" || exit 1
is "without the lock on the accounts the race for the last funds is seen" "$(last_funds)" "0 40000/4000.00/60000"
again
is "two employees ask for the last funds at once: one of them gets them" "$(last_funds)" "1 40000/4000.00/60000"

db -c "UPDATE public.exchange_rates SET usd_cup_rate = 1100" >/dev/null
two "SELECT public.revalue_anchored_wallets()" "$(open 2 11000)"
is "a shipment is requested during the nightly job: it waits and nothing is lost" "$(cat "$TMP/two")$(db -c "$acc")" "33000/3000.00/71000"

db -c "UPDATE public.ledger_transactions SET idempotency_key = idempotency_key || ':' || id WHERE type = 'fx_revaluation'" >/dev/null
two "$(cancel 1)" "SELECT public.revalue_anchored_wallets()"
is "the nightly job arrives during a cancellation: it waits and sees the whole balance" "$(db -c "$acc")" "97900/8900.00/12000"

db -c "SELECT set_config('rehearsal.ledger_down', '1', false)" -c "$(cancel 2)" >/dev/null  # canceled, not given back
two "SELECT public._business_hold_release('${R}2')" "SELECT public._business_hold_release('${R}2')"
is "two releases of the same ride at once: one gives it back" \
  "$(grep -h released "$TMP/one" "$TMP/two" | tr '\n' ' ')$(db -c "$acc")" "released already_released 108900/9900.00/1000"

# The account stays locked longer than the release waits: the cancellation does not wait for it.
again; db -c "$(open 1 3000)" >/dev/null
s_ -c BEGIN -c "SELECT 1 FROM public.wallet_accounts WHERE corporate_account_id IS NOT NULL FOR UPDATE" -c "SELECT pg_sleep(3.5)" -c COMMIT >/dev/null & sleep 0.3
from=$SECONDS; got=$(s_ -c "$(cancel 1) RETURNING status"); took=$((SECONDS - from))
got="$got $([ "$took" -le 3 ] && echo soon || echo "after ${took}s") $(db -c "SELECT status || '/' || (SELECT metadata->>'sqlstate' FROM public.rpc_attempt_log) FROM public.business_holds")"; wait
is "the account is busy: the shipment is canceled and the reserve waits" "$got" "canceled soon active/55P03"
is "and the job gives it back" "$(db -c "SELECT public.release_canceled_business_holds()") $(db -c "$acc")" "1 100000/10000.00/0"

# Many at once: nobody waits for ever and the money adds up. The order of the locks is L1 in tests.sql.
P=88888888-0000-4000-8000-000000000
crowd() {
  db -c "INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled) VALUES ('bbbbbbbb-0000-4000-8000-00000000000b', true)
           ON CONFLICT (corporate_account_id) DO UPDATE SET enrolled = true;
         SELECT set_config('request.jwt.claim.sub', 'e0000000-0000-4000-8000-000000000005', false);
         SELECT public.admin_credit_business('bbbbbbbb-0000-4000-8000-00000000000b', 100000, 'Transfer 0002', 'Recibo 18');
         ALTER TABLE public.rides DISABLE TRIGGER trg_rides_validate_corporate;
         INSERT INTO public.rides (id, customer_id, corporate_account_id, payment_method, estimated_fare_cup)
           SELECT ('88888888-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'c0000000-0000-4000-8000-000000000003',
                  (ARRAY['aaaaaaaa-0000-4000-8000-00000000000a', 'bbbbbbbb-0000-4000-8000-00000000000b'])[1 + n % 2]::uuid, 'corporate', 100
           FROM generate_series(1, 128) n;" >/dev/null || exit 2
}
# One transaction cancels a shipment of the business with the highest account and four of the other, as the
# cron job of the abandoned searches does, while the nightly job goes up through the accounts. The release
# gives up, never the job: it revalues every wallet or none. 'wallets revalued, reserves waiting, given back later'.
night_meets() {
  local high; high=$(db -c "SELECT CASE WHEN corporate_account_id::text LIKE 'b%' THEN 121 ELSE 122 END FROM public.wallet_accounts WHERE corporate_account_id IS NOT NULL AND account_type = 'corporate_cash' ORDER BY id DESC LIMIT 1")
  db -c "SELECT public._business_hold_open(id, 1000) FROM public.rides WHERE id IN ('$P$high', '$P$((243 - high))', '$P$((245 - high))', '$P$((247 - high))', '$P$((249 - high))');
         UPDATE public.exchange_rates SET usd_cup_rate = 1100" >/dev/null
  s_ -c BEGIN -c "UPDATE public.rides SET status = 'canceled' WHERE id = '$P$high'" -c "SELECT pg_sleep(0.35)" \
     -c "UPDATE public.rides SET status = 'canceled' WHERE id IN (SELECT ride_id FROM public.business_holds WHERE status = 'active')" -c COMMIT >/dev/null & sleep 0.2
  local night; night=$(s_ -c "SELECT public.revalue_anchored_wallets()" | grep -oE '^[0-9]+$|deadlock detected'); wait
  echo "$night $(db -c "SELECT count(*) FILTER (WHERE status = 'active') || '/' || public.release_canceled_business_holds() FROM public.business_holds")"
}
sed 's/ FOR UPDATE NOWAIT;$/ FOR UPDATE;/' "$MIG" > "$TMP/waits.sql"; fresh; apply "$TMP/waits.sql" || exit 1; crowd
is "if every release waited, a cancellation of several shipments would kill the nightly job" "$(night_meets | cut -d' ' -f1,2)" "deadlock detected"
again; crowd
is "several shipments canceled at once during the nightly job: the job ends, their reserves wait" "$(night_meets)" "3 4/4"
db -c "DELETE FROM public.business_holds" >/dev/null
night="UPDATE public.ledger_transactions SET idempotency_key = idempotency_key || ':' || id WHERE type = 'fx_revaluation'; UPDATE public.exchange_rates SET usd_cup_rate = 900 + (random() * 200)::int; SELECT public.revalue_anchored_wallets();"
for w in 0 1 2; do
  for n in $(seq $((w * 40 + 1)) $((w * 40 + 40))); do id="88888888-0000-4000-8000-$(printf %012d "$n")"
    echo "SELECT public._business_hold_open('$id', 700);"; [ $((n % 4)) -ne 0 ] && echo "UPDATE public.rides SET status = 'canceled' WHERE id = '$id';"
  done > "$TMP/w$w.sql"; done
for i in $(seq 1 40); do echo "$night"; done > "$TMP/w3.sql"
for w in 0 1 2 3; do s_ -f "$TMP/w$w.sql" > "$TMP/w$w.out" & done; wait
db -c "SELECT public.release_canceled_business_holds()" >/dev/null  # the ones that waited too long on a slow machine
db -c "UPDATE public.exchange_rates SET usd_cup_rate = 1000; $night" -c "UPDATE public.exchange_rates SET usd_cup_rate = 1000; UPDATE public.ledger_transactions SET idempotency_key = idempotency_key || ':' || id WHERE type = 'fx_revaluation'; SELECT public.revalue_anchored_wallets()" >/dev/null
is "120 shipments, 90 cancellations and 40 nightly jobs at once: no error" "$(cat "$TMP"/w?.out | grep -c ERROR)" "0"
is "30 reserves are left, and only theirs" "$(db -c "SELECT count(*) FILTER (WHERE status = 'active') || '/' || count(*) FROM public.business_holds") $(db -c "SELECT sum(balance) FROM public.wallet_accounts WHERE account_type = 'business_hold'")" "30/120 21000"
is "no transaction creates or loses money, and every balance is the sum of its movements" "$(db -c "SELECT
    (SELECT count(*) FROM (SELECT 1 FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.type <> 'recharge' GROUP BY e.transaction_id HAVING sum(e.amount) <> 0) x)
    || '/' || (SELECT count(*) FROM public.wallet_accounts w WHERE w.corporate_account_id IS NOT NULL AND w.balance <> (SELECT sum(e.amount) FROM public.ledger_entries e WHERE e.account_id = w.id))")" "0/0"
is "and every balance is worth its dollars" "$(db -c "SELECT bool_and(abs(balance - anchor_usd_cents * 10) <= 1) FROM public.wallet_accounts WHERE corporate_account_id IS NOT NULL AND account_type = 'corporate_cash'")" "t"
