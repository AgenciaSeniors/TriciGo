# Races of the 00849 rehearsal, with sessions of their own on the migrated database. run.sh sources it.
# Each one starts with one or two shipments on their way: 100 CUP available, 80 and 50 reserved.
again() { fresh; apply "$MIG" || { cat "$TMP/apply.err"; exit 1; }; check; report "" || exit 1; db -c "SELECT rehearsal.parcel(200, 80, 80)" -c BEGIN -c COMMIT >/dev/null; }
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt "$@" 2>&1; }
# Runs the first in a transaction that waits 0.6 s before COMMIT, and the second 0.2 s later.
two() { s_ -c BEGIN -c "$1" -c "SELECT pg_sleep(0.6)" -c COMMIT > "$TMP/one" & sleep 0.2; s_ -c "$2" > "$TMP/two"; wait; }
is() { [ "$2" = "$3" ] && echo "PASS $1" || { echo "FAIL $1: expected [$3], got [$2]"; bad=1; }; }
now_() { db -c "SELECT rehearsal.money() || ' ' || (SELECT string_agg(status, '/' ORDER BY ride_id) FROM public.business_holds)"; }
end_="UPDATE public.rides SET status = 'completed', completed_at = now() WHERE id = '99999999-0000-4000-8000-000000000001' AND status = 'in_progress' RETURNING 'ended'"
job="SELECT public.settle_business_shipments()"

again
from=$(date +%s%N); two "SELECT public.revalue_anchored_wallets()" "$end_"; 
is "the ride ends during the nightly job: it does not wait, and the charge is for later" "$(cat "$TMP/two") $(now_) $(db -c "SELECT metadata->>'sqlstate' FROM public.rpc_attempt_log")" "ended 120/12.00/80 0/0.00 0 active 55P03"
is "and the job charges it" "$(db -c "$job") $(now_)" "1 120/12.00/0 68/6.80 12 captured"

again
two "$end_" "SELECT public.revalue_anchored_wallets()"
is "the nightly job arrives while a ride ends: it waits and sees what was paid" "$(now_)" "120/12.00/0 68/6.80 12 captured"

again
two "$end_" "$end_"
is "the driver taps twice: one charge" "$(cat "$TMP/one" "$TMP/two" | grep -c ended) $(now_)" "1 120/12.00/0 68/6.80 12 captured"

again; db -c "SELECT set_config('rehearsal.ledger_down', '1', false)" -c "$end_" >/dev/null
two "$job" "$job"
is "two jobs at once: one charge" "$(cat "$TMP/one" "$TMP/two" | grep -c '^1$') $(now_)" "1 120/12.00/0 68/6.80 12 captured"

again; db -c "SELECT rehearsal.parcel(120, 50, 50, 0, 2)" >/dev/null
two "$end_" "${end_/0001\'/0002\'}"
is "two shipments of one business end at once: the second does not wait" "$(cat "$TMP/two") $(now_)" "ended 70/7.00/50 68/6.80 12 captured/active"
is "and nothing is lost" "$(db -c "$job") $(now_)" "1 70/7.00/0 110/11.00 20 captured/captured"
