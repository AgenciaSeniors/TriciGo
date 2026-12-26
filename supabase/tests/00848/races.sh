# Races of the 00848 rehearsal, with sessions of their own on the migrated database. run.sh sources it.
# Each one starts from what tests.sql leaves: the quotes of Cora (1, 2) and Gil (3 for A, 4 for B), no rides.
CORA=c0000000-0000-4000-8000-000000000003 GIL=10000000-0000-4000-8000-000000000007
again() { fresh; apply "$MIG" || { cat "$TMP/apply.err"; exit 1; }; check; report "" || exit 1; }
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt "$@" 2>&1; }
book() { db -c "SELECT rehearsal.book($1, $2, '${3:-{\}}')"; }
# as WHO SQL: that statement, by somebody signed in.
as() { echo "SET request.jwt.claim.sub = '$1'; SET ROLE authenticated; $2; RESET ROLE"; }
# A personal ride and a shipment of the same person, at once: what the second one reads is about the first.
own="INSERT INTO public.rides (customer_id, service_type, payment_method, pickup_location, dropoff_location, estimated_fare_cup, estimated_distance_m, estimated_duration_s)
  VALUES ('$CORA', 'moto_standard', 'cash', ST_SetSRID(ST_MakePoint(-82.38, 23.13), 4326), ST_SetSRID(ST_MakePoint(-82.36, 23.14), 4326), 1185, 6400, 700)"
# Runs the first in a transaction that waits 0.6 s before COMMIT, and the second 0.2 s later.
two() { s_ -c BEGIN -c "$1" -c "SELECT pg_sleep(${3:-0.6})" -c COMMIT > "$TMP/one" & sleep 0.2; s_ -c "$2" > "$TMP/two"; wait; }
left="SELECT (SELECT count(*) FROM public.rides) || '/' || (SELECT count(*) FROM public.business_holds) || '/' || (SELECT count(*) FROM public.dispatch_log)"
is() { [ "$2" = "$3" ] && echo "PASS $1" || { echo "FAIL $1: expected [$3], got [$2]"; bad=1; }; }
word() { grep -oE '"repeated": (true|false)|business_[a-z_]+|corporate_[a-z_]+|not_business_member' "$1" | head -1; }

tabs() { two "$(as $CORA "$(book 1 1)")" "$(as $CORA "$(book 2 1)")"; echo "$(word "$TMP/one") $(word "$TMP/two") $(db -c "$left")"; }
sed 's/^  FOR NO KEY UPDATE OF e;$/;/' "$MIG" > "$TMP/nolock.sql"; fresh; apply "$TMP/nolock.sql" || exit 1; check
is "without the lock on the membership the second tab is told that something else is in the way" "$(tabs)" '"repeated": false business_requester_busy 1/1/1'
again
is "the same request from two tabs, each with its quote: one shipment, and both know it" "$(tabs)" '"repeated": false "repeated": true 1/1/1'

again
two "$(as $CORA "$(book 1 1)")" "$(as $CORA "$(book 2 2)")"
is "two requests of one person: the second waits and hears why" "$(grep -c 'Ya tienes un envío en curso' "$TMP/two") $(db -c "$left")" "1 1/1/1"

again; two "$(as $CORA "$own")" "$(as $CORA "$(book 1 1)")"
is "a ride of their own at the same moment: it says that one is in the way" "$(grep -c 'Tienes un viaje tuyo en curso' "$TMP/two") $(db -c "$left")" "1 1/0/0"

again
two "$(as $GIL "$(book 3 1)")" "$(as $GIL "$(book 4 2 '{"pickup_id": "b1000000-0000-4000-8000-000000000001"}')")"
is "the same person for two businesses at once: one ride" "$(grep -c 'Ya tienes un envío en curso' "$TMP/two") $(db -c "$left")" "1 1/1/1"

again; db -c "UPDATE public.wallet_accounts SET balance = 1500 WHERE corporate_account_id = 'aaaaaaaa-0000-4000-8000-00000000000a' AND account_type = 'corporate_cash'" >/dev/null
two "$(as $CORA "$(book 1 1)")" "$(as $GIL "$(book 3 1)")"
is "two employees and money for one shipment" "$(grep -c 'saldo' "$TMP/two") $(db -c "$left")" "1 1/1/1"

again; db -c "UPDATE public.corporate_accounts SET monthly_budget_trc = 2000 WHERE id = 'aaaaaaaa-0000-4000-8000-00000000000a'" >/dev/null
two "$(as $CORA "$(book 1 1)")" "$(as $GIL "$(book 3 1)")"
is "and budget for one" "$(grep -c 'pasa su presupuesto' "$TMP/two") $(db -c "$left")" "1 1/1/1"

out="UPDATE public.corporate_employees SET is_active = false WHERE user_id = '$CORA'"
again; two "$out" "$(as $CORA "$(book 1 1)")"
is "taken out of the business while they book: no shipment" "$(grep -c 'No perteneces a este negocio' "$TMP/two") $(db -c "$left")" "1 0/0/0"
again; two "$(as $CORA "$(book 1 1)")" "$out RETURNING 'out'"
is "taken out just after: it waits, and the shipment is canceled with its money back" "$(cat "$TMP/two") $(db -c "SELECT r.status || '/' || h.status FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id")" "out canceled/released"

# The account of the business stays locked longer than a person should wait.
again
s_ -c BEGIN -c "SELECT 1 FROM public.wallet_accounts WHERE corporate_account_id IS NOT NULL FOR UPDATE" -c "SELECT pg_sleep(3.6)" -c COMMIT >/dev/null & sleep 0.2
got=$(s_ -c "$(as $CORA "$(book 1 1)")" | grep -c 'Hay otro movimiento de este negocio'); wait
is "the account is busy: they are told to try again, and nothing is left" "$got $(db -c "$left")" "1 0/0/0"
is "and the same request then goes in" "$(s_ -c "$(as $CORA "$(book 1 1)")" | grep -oE '"repeated": [a-z]+') $(db -c "$left")" '"repeated": false 1/1/1'

# A driver ends another ride: their row is taken, and the first round of offers wants it with this business's account in hand.
again; db -c "INSERT INTO public.driver_profiles (id, user_id) VALUES ('$GIL', '$GIL')" >/dev/null
s_ -c BEGIN -c "UPDATE public.driver_profiles SET total_rides_completed = 1" -c "SELECT pg_sleep(1.6)" -c COMMIT >/dev/null & sleep 0.2
from=$(date +%s%N); got=$(s_ -c "$(as $CORA "$(book 1 1)")" | grep -oE '"repeated": [a-z]+'); took=$((($(date +%s%N) - from) / 1000000))
is "a driver is busy: the shipment is asked for without waiting for them, and its round comes later" "$got $([ "$took" -lt 1000 ] && echo soon || echo "after $took ms") $(db -c "$left")" '"repeated": false soon 1/1/0'
wait
