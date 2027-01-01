# Races of the 00872 rehearsal, with sessions of their own on the migrated database. run.sh sources it.
# Each one starts with a shipment of Cora's with Fede at the door, or still looking for a driver.
again() { fresh; apply "$MIG" || { cat "$TMP/apply.err"; exit 1; }; check; report "" || exit 1
  db -c "CREATE FUNCTION rehearsal.as_(p_uid text, p_sql text) RETURNS text LANGUAGE plpgsql AS \$\$ DECLARE v text; d text; BEGIN
           PERFORM set_config('request.jwt.claim.sub', p_uid, true); EXECUTE p_sql INTO v; PERFORM set_config('request.jwt.claim.sub', '', true); RETURN v;
         EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL; RETURN d; END \$\$" \
     -c "SELECT rehearsal.as_('$cora', rehearsal.book(1))" -c "UPDATE public.rides SET created_at = now() - interval '61 minutes'" >/dev/null; }
taken() { db -c "UPDATE public.rides SET status = 'arrived_at_pickup', accepted_at = now(), driver_id = 'f1000000-0000-4000-8000-000000000006'" >/dev/null; }
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt "$@" 2>&1; }
# Runs the first in a transaction that waits 0.6 s before COMMIT, and the second 0.2 s later.
two() { s_ -c BEGIN -c "$1" -c "SELECT pg_sleep(0.6)" -c COMMIT > "$TMP/one" & sleep 0.2; s_ -c "$2" > "$TMP/two"; wait; }
is() { [ "$2" = "$3" ] && echo "PASS $1" || { echo "FAIL $1: expected [$3], got [$2]"; bad=1; }; }
now_() { db -c "SELECT r.status || ' ' || h.status || ' ' || (SELECT string_agg(w.balance::text, '/' ORDER BY w.account_type::text DESC) FROM public.wallet_accounts w WHERE w.corporate_account_id = h.corporate_account_id)
                FROM public.rides r JOIN public.business_holds h ON h.ride_id = r.id"; }
cora=c0000000-0000-4000-8000-000000000003; ana=a0000000-0000-4000-8000-000000000001; beto=b0000000-0000-4000-8000-000000000002; gil=10000000-0000-4000-8000-000000000007
cancel() { echo "SELECT rehearsal.as_('$1', 'SELECT public.cancel_business_shipment((SELECT id FROM public.rides), ''$2'')')"; }
pick="UPDATE public.rides SET status = 'in_progress', pickup_at = now() WHERE status = 'arrived_at_pickup' RETURNING 'picked'"

again; taken
two "$pick" "$(cancel "$ana" arrived_at_pickup)"
is "the driver picks it up while the admin cancels: it goes on, with its money" "$(cat "$TMP/two") $(now_)" "business_picked_up in_progress active 98815/1185"

again; taken
two "$(cancel "$ana" arrived_at_pickup)" "$pick"
is "the admin cancels first: the driver finds it canceled" "$(grep -c picked "$TMP/two") $(now_)" "0 canceled released 100000/0"

again
two "$(cancel "$cora" searching)" "$(cancel "$ana" searching)"
is "who asked and the admin cancel at once: one of them did, and the money comes back once" "$(cat "$TMP/two") $(now_) $(db -c "SELECT right(canceled_by::text, 1) FROM public.rides")" '{"status": "canceled", "changed": false} canceled released 100000/0 3'

again
two "UPDATE public.rides SET status = 'accepted', accepted_at = now(), driver_id = 'f1000000-0000-4000-8000-000000000006'" "SELECT public.expire_business_searches()"
is "a driver takes it while its time ends: the driver keeps it" "$(cat "$TMP/two") $(now_)" "0 accepted active 98815/1185"

again
two "SELECT public.expire_business_searches()" "$(cancel "$ana" searching)"
is "its time ends while the admin cancels: once" "$(cat "$TMP/two") $(now_) $(db -c "SELECT cancellation_reason FROM public.rides")" '{"status": "canceled", "changed": false} canceled released 100000/0 business_search_expired'

again; taken; db -c "UPDATE public.corporate_employees SET is_active = false WHERE user_id = '$cora'" >/dev/null
two "SELECT rehearsal.as_('$ana', 'SELECT public.hand_over_business_shipment((SELECT id FROM public.rides), ''$gil'')')" "$(cancel "$beto" arrived_at_pickup)"
is "an admin hands it over while the other cancels: it ends canceled" "$(cat "$TMP/two") $(now_)" '{"status": "canceled", "changed": true} canceled released 100000/0'
