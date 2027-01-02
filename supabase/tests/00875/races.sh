# Races of the 00875 rehearsal, with sessions of their own on the migrated database. run.sh sources it.
# again SHIPMENTS WAIT -> that many delivered shipments of company A, each with WAIT CUP of waiting.
again() { fresh; apply "$MIG" || { cat "$TMP/apply.err"; exit 1; }; db -f "$DIR/helpers.sql" >/dev/null || { echo "could not create the helpers" >&2; exit 2; }
  for n in $(seq 1 "$1"); do db -c "SELECT rehearsal.done($n, $2)" >/dev/null || { echo "could not prepare a race" >&2; exit 2; }; done; }
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v VERBOSITY=verbose "$@" 2>&1; }
# Each side is one statement of somebody: UID SQL UID SQL. The first waits 0.6 s before COMMIT, the second starts 0.2 s later.
two() {
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$1', true)" -c "$2" -c "SELECT pg_sleep(0.6)" -c COMMIT > "$TMP/one" & sleep 0.2
  s_ -c BEGIN -c "SELECT set_config('request.jwt.claim.sub', '$3', true)" -c "$4" -c COMMIT > "$TMP/two"; wait; }
said() { cat "$TMP/one" "$TMP/two" | grep -oE "$1" | LC_ALL=C sort | uniq -c | tr -s ' ' | tr '\n' ';'; }
is() { [ "$2" = "$3" ] && echo "PASS $1" || { echo "FAIL $1: expected [$3], got [$2]"; cat "$TMP/one" "$TMP/two"; bad=1; }; }
ana=a0000000-0000-4000-8000-000000000001; beto=b0000000-0000-4000-8000-000000000002; eva=e0000000-0000-4000-8000-000000000005
olga=20000000-0000-4000-8000-000000000008; hugo=30000000-0000-4000-8000-000000000009
fix() { echo "SELECT 'fixed ' || rehearsal.fix($1, $2, $3)"; }
pay="SELECT 'owed ' || (public.pay_business_pending('aaaaaaaa-0000-4000-8000-00000000000a', 300, '66666666-0000-4000-8000-000000000001') ->> 'owed_cup')"
refused='DETAIL:  [a-z_]+'

again 1 0
two $eva "$(fix 200 1185 1)" $eva "$(fix 200 1185 1)"
is "the same correction twice at once: one" "$(said "fixed [0-9a-z/]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 fixed 0/200/985/false; 1 fixed 0/200/985/true; 99015/9901.50/0 1007/100.70 -22"

again 1 0
two $eva "$(fix 1185 1185 1)" $hugo "$(fix 1185 1185 2)"
is "two admins give all of it back at once: once" "$(said "fixed [0-9a-z/]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 DETAIL: business_cost_changed; 1 fixed 0/1185/0/false; 100000/10000.00/0 1007/100.70 -1007"

again 1 300
two $ana "$pay" $eva "$(fix 300 1485 1)"
is "the business pays the wait while it is corrected: what it paid goes back" "$(said "owed [0-9]+|fixed [0-9a-z/]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 fixed 0/300/1185/false; 1 owed 0; 98815/9881.50/0 1262/126.20 -77 owes 0"

again 1 300
two $eva "$(fix 300 1485 1)" $ana "$pay"
is "the other way round: there is nothing left to pay" "$(said "owed [0-9]+|fixed [0-9a-z/]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 DETAIL: pending_amount_changed; 1 fixed 300/0/1185/false; 98815/9881.50/0 1262/126.20 -77 owes 0"

again 1 0; db -c "SELECT rehearsal.dispute(rehearsal.ride())" >/dev/null
two $hugo "SELECT rehearsal.refund(1000, '$hugo')" $eva "$(fix 1000 1185 1)"
is "a dispute and a correction at once: never more than it cost" "$(said "refunded|fixed [0-9a-z/]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 DETAIL: business_cost_changed; 1 refunded; 99815/9981.50/0 1007/100.70 -822"

again 2 0
two $eva "$(fix 200 1185 1)" $hugo "SELECT 'fixed ' || rehearsal.fix(100, 1185, 2, 2)"
is "two shipments of the same business at once: both" "$(said "fixed [0-9a-z/]+|$refused") $(db -c "SELECT rehearsal.money()")" " 1 fixed 0/100/1085/false; 1 fixed 0/200/985/false; 97930/9793.00/0 2014/201.40 56"

again 1 0
two $ana "SELECT 'claim ' || rehearsal.claim('lost', 1)" $beto "SELECT 'claim ' || rehearsal.claim('damaged', 2)"
is "two admins claim at once: one claim" "$(said "claim [a-z]+/[a-z]+|$refused") $(db -c "SELECT count(*) FROM public.business_claims")" " 1 DETAIL: claim_already_open; 1 claim open/false; 1"
two $olga "SELECT 'answer ' || rehearsal.answer('open', 'resolved')" $eva "SELECT 'answer ' || rehearsal.answer('open', 'rejected')"
is "two of the team answer at once: one answer" "$(said "answer [a-z]+|$refused") $(db -c "SELECT status FROM public.business_claims")" " 1 DETAIL: claim_changed; 1 answer resolved; resolved"
