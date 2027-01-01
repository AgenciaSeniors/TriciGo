# Races of the 00873 rehearsal, with sessions of their own on the migrated database. run.sh sources it.
# again SHIPMENTS -> that many parcels whose drivers found nobody: the shop decides. Company A has 100,000 CUP.
again() { fresh; apply "$MIG" || { cat "$TMP/apply.err"; exit 1; }; db -f "$DIR/helpers.sql" >/dev/null || { echo "could not create the helpers" >&2; exit 2; }
  for n in $(seq 1 "$1"); do db -c "SELECT rehearsal.on_way($n)" -c "SELECT rehearsal.nobody($n)" >/dev/null || { echo "could not prepare a race" >&2; exit 2; }; done; }
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v VERBOSITY=verbose "$@" 2>&1; }
# Each side is one statement of somebody: two UID SQL UID SQL. The first waits 0.6 s before COMMIT, the second starts 0.2 s later.
two() {
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$1', true)" -c "$2" -c "SELECT pg_sleep(0.6)" -c COMMIT > "$TMP/one" & sleep 0.2
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$3', true)" -c "$4" -c COMMIT > "$TMP/two"; wait; }
said() { cat "$TMP/one" "$TMP/two" | grep -oE "$1" | LC_ALL=C sort | uniq -c | tr -s ' ' | tr '\n' ';'; }
is() { [ "$2" = "$3" ] && echo "PASS $1" || { echo "FAIL $1: expected [$3], got [$2]"; bad=1; }; }
ana=a0000000-0000-4000-8000-000000000001; beto=b0000000-0000-4000-8000-000000000002; fede=f0000000-0000-4000-8000-000000000006
eva=e0000000-0000-4000-8000-000000000005; cora=c0000000-0000-4000-8000-000000000003; account=aaaaaaaa-0000-4000-8000-00000000000a
back() { echo "SELECT 'return ' || (public.authorize_business_return(rehearsal.ride($1), 1185) ->> 'repeated')"; }
code="SELECT 'code ' || COALESCE(v ->> 'error', 'taken') FROM public.validate_delivery_otp(rehearsal.ride(), (SELECT delivery_otp FROM public.delivery_details WHERE ride_id = rehearsal.ride())) v"
job="SELECT 'job ' || public.run_business_parcels()"
pay() { echo "SELECT 'owed ' || (public.pay_business_pending('$account', $1, '$2') ->> 'owed_cup')"; }
k1=55555555-0000-4000-8000-000000000001; k2=55555555-0000-4000-8000-000000000002
refused='DETAIL:  [a-z_]+'

again 2; db -c "SELECT rehearsal.owes(3000)" -c "SELECT rehearsal.has(0)" >/dev/null
two $ana "$(back 1)" $beto "$(back 2)"
is "two shops ask for a return at once and only one fits under the limit" "$(said "return [a-z]+|$refused") $(db -c "SELECT count(*) || ' ' || sum(fare_cup - covered_cup) FROM public.business_returns")" " 1 DETAIL: return_over_limit; 1 return false; 1 1185"

again 2; db -c "SELECT rehearsal.has(1185)" >/dev/null
two $ana "$(back 1)" $beto "$(back 2)"
is "two shops, and the balance covers one: the second owes its own" "$(said "return [a-z]+") $(db -c "SELECT string_agg(covered_cup::text, ',' ORDER BY authorized_at) FROM public.business_returns") $(db -c "SELECT rehearsal.money()")" " 2 return false; 1185,0 0/0.00/3555 0/0.00 0"

again 1
two $ana "$(back 1)" $beto "$(back 1)"
is "two admins ask for the same return: one" "$(said "return [a-z]+") $(db -c "SELECT rehearsal.money()")" " 1 return false; 1 return true; 97630/9763.00/2370 0/0.00 0"

again 1
two $fede "$code" $ana "$(back 1)"
is "the recipient gives the code while the shop asks for the return: it is delivered" "$(said "code [a-z_]+|return [a-z]+|$refused") $(db -c "SELECT count(*) FROM public.business_returns")" " 1 DETAIL: parcel_changed; 1 code taken; 0"

again 1
two $ana "$(back 1)" $fede "$code"
is "the other way round: it comes back" "$(said "code [a-z_]+|return [a-z]+") $(db -c "SELECT count(*) FROM public.delivery_details WHERE delivery_otp_validated_at IS NOT NULL")" " 1 code parcel_changed; 1 return false; 0"

again 1
two $fede "SELECT rehearsal.deliver(rehearsal.ride())" $cora "SELECT 'cancel ' || (public.cancel_ride(rehearsal.ride(), NULL) ->> 'error')"
is "canceled while it is handed over: it is delivered and paid" "$(said "handed over|cancel [a-z_]+") $(db -c "SELECT rehearsal.money()")" " 1 cancel ride_already_closed; 1 handed over; 98815/9881.50/0 1007/100.70 178"

again 1; db -c "SELECT set_config('request.jwt.claim.sub', '$ana', false)" -c "$(back 1)" >/dev/null
two '' "$job" '' "$job"
is "two jobs at once: one return, and the way out charged once" "$(db -c "SELECT count(*) FROM public.rides WHERE id = rehearsal.back()") $(db -c "SELECT rehearsal.money()")" "1 97630/9763.00/1185 1007/100.70 178"

again 1; db -c "SELECT set_config('request.jwt.claim.sub', '$ana', false)" -c "$(back 1)" >/dev/null
s_ -c BEGIN -c "SELECT 1 FROM public.rides WHERE id = rehearsal.ride() FOR UPDATE" -c "SELECT pg_sleep(1.2)" -c COMMIT >/dev/null & sleep 0.2
s_ -c "$job" > "$TMP/two"; wait
is "somebody has the ride: the job says so and leaves the return as it was" "$(grep -c 'nothing could be done' "$TMP/two") $(db -c "SELECT status FROM public.business_returns") $(db -c "SELECT rehearsal.money()")" "1 authorized 97630/9763.00/2370 0/0.00 0"
is "and makes it the next minute" "$(db -c "$job") $(db -c "SELECT rehearsal.money()")" "job 1 97630/9763.00/1185 1007/100.70 178"

# The shop asks for the return in the minute 30, and the job waits for it: less than the half second the job waits at most.
late() { again 1; db -c "SELECT rehearsal.minutes_ago(30)" >/dev/null
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$ana', true)" -c "$(back 1)" -c "SELECT pg_sleep(0.4)" -c COMMIT > "$TMP/one" & sleep 0.2
  s_ -c "$job" > "$TMP/two"; wait
  late="$(said "return [a-z]+|job [0-9]+|nothing could be done") $(db -c "SELECT count(*) FROM public.business_parcel_events WHERE event = 'shop_did_not_answer'")"; }
late; is "the shop answers while the job looks: nobody is told that it did not" "$late" " 1 job 1; 1 return false; 0"
whole="$MIG"; MIG="$TMP/late.sql"; sed '/^      PERFORM 1 FROM public.business_parcels p WHERE p.ride_id = v_ride FOR UPDATE;$/d' "$whole" > "$MIG"
cmp -s "$whole" "$MIG" && { echo "could not break the migration: the lock of the job" >&2; exit 2; }
late; MIG="$whole"; is "without the lock of the job first, they are told" "$late" " 1 job 2; 1 return false; 1"

# The account of the commissions exists since the first ride; the stand-in that creates it is not made for two at once.
again 0; db -c "SELECT rehearsal.owes(3000)" -c "SELECT public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue')" >/dev/null
two $ana "$(pay 1000 $k1)" $ana "$(pay 1000 $k1)"
is "the same payment twice at once: one" "$(said 'owed [0-9]+') $(db -c "SELECT rehearsal.money()")" " 2 owed 2000; 99000/9900.00/0 0/0.00 1000 owes 2000"
two $ana "$(pay 2000 $k2)" $beto "$(pay 2000 "${k2%2}3")"
is "two admins pay all of it at once: it is paid once" "$(said "owed [0-9]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 DETAIL: pending_amount_changed; 1 owed 0; 97000/9700.00/0 0/0.00 3000 owes 0"

again 1; db -c "SELECT rehearsal.owes(4800)" -c "SELECT rehearsal.has(0)" >/dev/null
two 30000000-0000-4000-8000-000000000009 "SELECT 'limit ' || (public.admin_set_business_pending_limit('$account', 6000, 'Acordado') ->> 'changed')" $ana "$(back 1)"
is "the limit goes up while the shop asks: the return waits and fits" "$(said "limit [a-z]+|return [a-z]+|$refused")" " 1 limit true; 1 return false;"

# A part is paid while the limit goes down: what it has reached is counted once the payment is done.
again 0; db -c "SELECT rehearsal.owes(3000)" -c "SELECT public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue')" >/dev/null
lower="SELECT 'limit ' || (public.admin_set_business_pending_limit('$account', 3000, 'Acordado') ->> 'changed')"
two $ana "$(pay 1 $k1)" 30000000-0000-4000-8000-000000000009 "$lower"
is "a payment, and then a limit it no longer reaches: open" "$(said "limit [a-z]+|owed [0-9]+|$refused") $(db -c "SELECT count(*) FROM public.business_order_blocks")" " 1 limit true; 1 owed 2999; 0"
again 0; db -c "SELECT rehearsal.owes(3000)" -c "SELECT public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue')" >/dev/null
two 30000000-0000-4000-8000-000000000009 "$lower" $ana "$(pay 1 $k1)"
is "the other way round: closed, with 2,999 to pay" "$(said "limit [a-z]+|owed [0-9]+|$refused") $(db -c "SELECT count(*) FROM public.business_order_blocks")" " 1 limit true; 1 owed 2999; 1"

# Somebody has the account of the business when the shop cancels with the driver at its door.
again 0; db -c "SELECT rehearsal.owes(3000)" -c "SELECT rehearsal.at_shop()" >/dev/null || exit 2
s_ -c BEGIN -c "SELECT count(*) FROM (SELECT 1 FROM public.wallet_accounts WHERE corporate_account_id = '$account' FOR UPDATE) w" -c "SELECT pg_sleep(1.6)" -c COMMIT >/dev/null & sleep 0.2
s_ -c "UPDATE public.rides SET status = 'canceled', canceled_at = now() WHERE id = rehearsal.ride()" > "$TMP/two"; wait
is "canceled at the shop while somebody has the account: canceled, and what the wait filled stays" "$(grep -c ERROR "$TMP/two") $(db -c "SELECT status FROM public.rides WHERE id = rehearsal.ride()") $(db -c "SELECT count(*) FROM public.business_order_blocks")" "0 canceled 1"

# The business pays while a shipment is canceled at the shop, and its wait had filled the limit: 3,000 owed, 2,000 of that wait
# and 500 of another one that goes on. What the cancellation remembers is about a debt that somebody pays in that moment.
# after: what is owed, is it closed, and the same with 100 more: what was remembered must not wait for the next debt.
gone="UPDATE public.rides SET status = 'canceled', canceled_at = now() WHERE id = rehearsal.ride()"
full() { again 0; db -c "SELECT rehearsal.at_shop()" -c "SELECT rehearsal.at_shop(2, 10)" -c "SELECT rehearsal.owes(3000)" \
  -c "SELECT public.ensure_wallet_account('00000000-0000-0000-0000-000000000001', 'platform_revenue')" >/dev/null || { echo "could not fill the limit" >&2; exit 2; }; }
after() { local due="SELECT concat_ws(' ', owed_cup, blocked, committed_cup > 0) FROM public._business_pending('$account')"
  echo "$(said "owed [0-9]+|ERROR|$refused") $(db -c "SELECT status FROM public.rides WHERE id = rehearsal.ride()") $(db -c "$due") $(db -c "SELECT rehearsal.owes(100, 2)" >/dev/null; db -c "$due")"; }
# meanwhile CUP -> the payment has the account, and the shop cancels before it commits.
meanwhile() { full
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$ana', true)" -c "$(pay "$1" $k1)" -c "SELECT pg_sleep(0.9)" -c COMMIT > "$TMP/one" & sleep 0.2
  s_ -c "$gone" > "$TMP/two"; wait; }
# late_cancel CUP -> the cancellation read the debt while somebody else had the account, and commits after the payment.
late_cancel() { full
  s_ -c BEGIN -c "SELECT count(*) FROM (SELECT 1 FROM public.wallet_accounts WHERE corporate_account_id = '$account' FOR UPDATE) w" -c "SELECT pg_sleep(1.4)" -c COMMIT >/dev/null & sleep 0.2
  s_ -c BEGIN -c "$gone" -c "SELECT pg_sleep(2.5)" -c COMMIT > "$TMP/two" & sleep 1.5
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$ana', true)" -c "$(pay "$1" $k1)" -c COMMIT > "$TMP/one"; wait; }
meanwhile 3000; is "it pays everything and a shipment is canceled meanwhile: open" "$(after)" " 1 owed 0; canceled 0 f t 100 f t"
late_cancel 3000; is "the same, and the cancellation commits last: open" "$(after)" " 1 owed 0; canceled 0 f t 100 f t"
meanwhile 1; is "it pays 1 and a shipment is canceled meanwhile: closed" "$(after)" " 1 owed 2999; canceled 2999 t t 3099 t t"
late_cancel 1; is "the same, and the cancellation commits last: closed" "$(after)" " 1 owed 2999; canceled 2999 t t 3099 t t"
