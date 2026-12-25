#!/usr/bin/env bash
# Rehearsal of migration 00842 (TG-444): the invitations of a pilot business.
#   supabase/tests/00842/run.sh none                                                -> must FAIL (exit 1)
#   supabase/tests/00842/run.sh supabase/migrations/00842_business_invitations.sql  -> must PASS:
#     migration twice + tests, a CRLF copy, broken copies the tests must catch, and two races.
# The contract, the connection and the helpers are in lib.sh. No PostGIS needed.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
. "$DIR/lib.sh"
[ "$MIG" = none ] && red
green
crlf

broken "the check of who invites"            "I5"  's/^  IF v_uid IS NULL OR NOT public.is_corp_admin\(p_account_id\)$/  IF v_uid IS NULL/'
broken "the account that invites working"    "I5a" 's/ AND u.is_active\) THEN$/) THEN/'
broken "the sender having an account"        "A16a" 's/^           JOIN public.users u ON u.id = e.user_id AND u.is_active$//'
broken "the cut name"                        "M8a" 's/left\(ca.name, 80\)/ca.name/'
broken "invitations going with their sender" "Z3"  's/(invited_by .*) ON DELETE CASCADE/\1/'
broken "the number going with its person"    "Z4"  's/(answered_by .*) ON DELETE CASCADE/\1/'
broken "the check of who reads the list"     "L3"  's/^  IF auth.uid\(\) IS NULL OR NOT public.is_corp_admin\(p_account_id\) THEN/  IF auth.uid() IS NULL THEN/'
broken "the check of who takes it back"      "V5"  's/ AND public.is_corp_admin\(i.corporate_account_id\)$//'
broken "the pilot check"                     "I13" 's/^  IF NOT public._business_pilot_enrolled\(p_account_id\) THEN/  IF false THEN/'
broken "the search that reads it otherwise"  "I17" 's/^     OR v_phone <> public._normalize_cuban_phone\(v_phone\) THEN/     THEN/'
broken "whose number it is, to answer"       "A4"  's/ AND public._user_id_by_verified_phone\(i.phone\) = v_uid$//'
broken "whose number it is, to see it"       "M4"  's/^    AND public._user_id_by_verified_phone\(i.phone\) = me.id$//'
broken "the sender still being an admin"     "A15" "s/ AND e.role = 'admin' AND e.is_active\)/)/"
broken "the end of an invitation"            "A13" 's/p_invitation.expires_at > now\(\) AND EXISTS/EXISTS/'
broken "the same invitation, asked twice"    "R1"  "s/^    IF public._business_invitation_state\(v_row\) = 'pending' THEN/    IF false THEN/"
broken "the limit of the day"                "X2"  's/^  c_per_day   CONSTANT integer := 50;/  c_per_day   CONSTANT integer := 5000;/'
broken "the limit of a number"               "X5"  's/^  c_per_phone CONSTANT integer := 3;/  c_per_phone CONSTANT integer := 3000;/'
broken "the reduced name"                    "P1"  's/public._third_party_person_name\(u.full_name\) FROM/u.full_name FROM/'
broken "the role of who is in already"       "A23" 's/^    WHERE NOT corporate_employees.is_active;/    ;/'
broken "the push that cannot fail"           "P3"  's/^EXCEPTION WHEN OTHERS THEN/EXCEPTION WHEN division_by_zero THEN/'
broken "the REVOKE on the table"             "has SELECT on business_invitations" 's/^REVOKE ALL ON public.business_invitations.*$//'
broken "the REVOKE on a function"            "a client can call" 's/^REVOKE ALL ON FUNCTION public.answer_business_invitation.*$//'
broken "the REVOKE on an inner function"     "a client can call" 's/^REVOKE ALL ON FUNCTION public._business_invitation_state.*$//'

# ── Races: two real sessions. The first one keeps its transaction open until the second one waits. ──
ANA=a0000000-0000-4000-8000-000000000001; GIL=10000000-0000-4000-8000-000000000007; A=aaaaaaaa-0000-4000-8000-00000000000a
person() { echo "SELECT set_config('request.jwt.claim.sub', '$1', true); SET LOCAL ROLE authenticated;"; }
# race FIRST SECOND -> the two transactions, the second one asked while the first is open.
race() {
  { echo "BEGIN; $1"; for _ in $(seq 100); do
      [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")" != 0 ] && break; sleep 0.05
    done; echo "COMMIT;"; } | db -o "$TMP/first" 2>"$TMP/first.err" &
  local first=$!; for _ in $(seq 100); do
    [ "$(db -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'")" != 0 ] && break; sleep 0.05; done
  db -v VERBOSITY=verbose -c "BEGIN; $2 COMMIT;" >"$TMP/second" 2>"$TMP/second.err"; wait "$first"
}
invite() { echo "$(person $ANA) SELECT public.create_business_invitation('$A', '$1');"; }
races() {
  fresh; apply "$MIG2" || { cat "$TMP/apply.err"; exit 1; }
  db -c "INSERT INTO public.business_invitations (corporate_account_id, phone, role, status, invited_by)
         SELECT '$A', '+5355' || lpad(n::text, 6, '0'), 'employee', 'revoked', '$ANA' FROM generate_series(1, 49) n" || exit 2
  race "$(invite 50000007)" "$(invite 50000009)"
  cp "$TMP/second.err" "$TMP/limit.err"; LAST="$(db -c "SELECT count(*) FROM public.business_invitations")"
  db -c "DELETE FROM public.business_invitations; INSERT INTO public.business_invitations (id, corporate_account_id, phone, role, invited_by)
         VALUES ('77777777-0000-4000-8000-000000000001', '$A', '+5350000007', 'employee', '$ANA')" || exit 2
  race "$(person $ANA) SELECT public.revoke_business_invitation('77777777-0000-4000-8000-000000000001');" \
       "$(person $GIL) SELECT public.answer_business_invitation('77777777-0000-4000-8000-000000000001', true);"
  STAFF="$(db -c "SELECT count(*) FROM public.corporate_employees WHERE user_id = '$GIL'")"
}
MIG2="$MIG"; races
[ "$LAST" = 50 ] && grep -q "muchas invitaciones hoy" "$TMP/limit.err" && echo "PASS two at once do not pass the limit of the day" || { echo "FAIL two at once leave $LAST invitations in a day: $(cat "$TMP/limit.err")"; bad=1; }
[ "$STAFF" = 0 ] && grep -q "retiró esta invitación" "$TMP/second.err" && echo "PASS a yes that crosses with taking it back finds it canceled" || { echo "FAIL a yes that crosses with taking it back: $(cat "$TMP/second.err")"; bad=1; }
# The two races see the locks: without them they fail.
sed -E "s/ WHERE ca.id = p_account_id FOR NO KEY UPDATE;/ WHERE ca.id = p_account_id;/" "$MIG" > "$TMP/nolock.sql"; MIG2="$TMP/nolock.sql"; races
[ "$LAST" = 51 ] && echo "PASS without the lock on the company the race passes the limit" || { echo "FAIL without the lock the race does not show: $LAST"; bad=1; }
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
