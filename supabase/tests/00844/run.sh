#!/usr/bin/env bash
# Rehearsal of migration 00844 (TG-446): the message, the page and the link of the recipient of a business
# shipment. Same contract as supabase/tests/_template/run.sh.
#   supabase/tests/00844/run.sh none                                                             -> must FAIL (exit 1)
#   supabase/tests/00844/run.sh supabase/migrations/00844_business_recipient_message_and_link.sql -> must PASS:
#     scaffold + migration twice + tests, then a CRLF copy, the same without the table of 00847, broken
#     copies the tests must catch, a shipment from the booking to the charge with the real functions, and a
#     link that is retired in one session while another takes it, in both orders.
# Exit 0 pass, 1 a check failed or the migration failed, 2 the rehearsal could not run.
# Connection: PGHOST (127.0.0.1), PGPORT (5433), PGUSER (pgtest, a superuser), PGBIN (folder of psql).
# Needs PostGIS, for the charge. The migration is applied as tricigo_owner, the scaffold's owner, which is not a
# superuser (production: postgres).
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C PGOPTIONS="-c client_min_messages=warning"
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_$(basename "$DIR")"
TMP="$(mktemp -d)" || { echo "could not create a temporary folder" >&2; exit 2; }
trap 'rm -rf "$TMP"; "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1' EXIT
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
# psql exits 3 when a statement raised an error: that is a result. Anything else means the rehearsal
# could not run (exit 2). Call these directly, never inside $( ).
sql_rc() { [ "$1" -eq 0 ] || [ "$1" -eq 3 ] || { echo "could not run $2 (psql exited $1)" >&2; exit 2; }; return "$1"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text);
         GRANT USAGE ON SCHEMA rehearsal TO PUBLIC; GRANT INSERT, SELECT ON rehearsal._t_fail TO PUBLIC;" >/dev/null || { echo "could not create rehearsal._t_fail" >&2; exit 2; }
}
apply() { local rc=0; db -1 -c "SET SESSION AUTHORIZATION tricigo_owner" -f "$1" >/dev/null 2>"$TMP/apply.err" || rc=$?; sql_rc "$rc" "the migration"; }
# Fills FAILS with the checks that did not hold, one per line.
check() { local rc=0; db -f "$DIR/tests.sql" >/dev/null 2>"$TMP/tests.err" || rc=$?
  sql_rc "$rc" tests.sql || { FAILS="tests.sql raised an error: $(grep -m1 ERROR "$TMP/tests.err")"; return; }
  FAILS=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || { echo "could not read rehearsal._t_fail" >&2; exit 2; }
  FAILS=${FAILS//$'\r'/}; }
report() { [ -z "$FAILS" ] && return 0; while IFS= read -r line; do echo "FAIL $1$line"; done <<< "$FAILS"; return 1; }

fresh
# The scaffold carries production's bodies (md5 read on 2026-12-25, with the two that 00819 and 00831 left), or the rehearsal proves nothing.
LIVE="$(db -c "SELECT string_agg(proname || ' ' || md5(prosrc), E'\n' ORDER BY proname COLLATE \"C\") FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('_third_party_person_name', 'check_rate_limit', 'cron_http_post', 'generate_share_token_on_accept', 'get_public_delivery_by_token',
                  'log_rpc_attempt', 'notify_delivery_recipient_on_accept', 'set_share_token_expiry', 'tg_rides_client_write_guard')" | tr -d '\r')"
[ "$LIVE" = "_third_party_person_name 5cf3955820fc9db845f8831fb791fc22
check_rate_limit 5a2e61635bf60849be2e5ca41cbd9889
cron_http_post 15d9ded451c60f92a0fd0a3c4e1ee0ab
generate_share_token_on_accept cac582dbc0ab24e1f530486ab6d6da2b
get_public_delivery_by_token e0a033e63ce115de493fd850031fcaab
log_rpc_attempt 0a902c34a1148dac5686403a7c941bc0
notify_delivery_recipient_on_accept 359013040c380773d0fbc6731735cc89
set_share_token_expiry c0bf4f31f67ead1f57732464292c11bf
tg_rides_client_write_guard dadf42ea83ba7ee425208128543162b0" ] || { echo "the scaffold does not carry production's bodies:"$'\n'"$LIVE" >&2; exit 2; }
if [ "$MIG" = none ]; then check; report "" && echo PASS; [ -z "$FAILS" ]; exit $?; fi

for pass in 1 2; do apply "$MIG" || { echo "FAIL migration (pass $pass)"; cat "$TMP/apply.err"; exit 1; }; done
check; report "" || exit 1
echo "PASS the migration, applied twice"

bad=0
sed 's/\r$//; s/$/\r/' "$MIG" > "$TMP/crlf.sql"
fresh; apply "$TMP/crlf.sql" || { echo "FAIL a CRLF copy does not apply"; cat "$TMP/apply.err"; exit 1; }
check; report "CRLF copy: " && echo "PASS a CRLF copy" || bad=1
crs=$(db -c "SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND position(chr(13) IN prosrc) > 0") || { echo "could not read what the CRLF copy left" >&2; exit 2; }
[ "${crs//$'\r'/}" = 0 ] \
  || { echo "FAIL a CRLF copy leaves carriage returns in a function"; bad=1; }

# 00847 creates business_holds and may come later: until then this changes nothing.
fresh; db -c "DROP TABLE public.business_holds" || exit 2
apply "$MIG" || { echo "FAIL it does not apply before 00847"; cat "$TMP/apply.err"; exit 1; }
check; report "before 00847: " && echo "PASS before 00847 everything stays as it was" || bad=1

# broken NAME EXPECTED SED -> the copy with that line broken has to fail the check EXPECTED, or the
# migration has to refuse it. A copy that sed did not change is a mistake of this script.
broken() {
  sed -E "$3" "$MIG" > "$TMP/broken.sql"
  cmp -s "$MIG" "$TMP/broken.sql" && { echo "could not break the migration: $1" >&2; exit 2; }
  fresh
  if ! apply "$TMP/broken.sql"; then
    grep -q "$2" "$TMP/apply.err" && echo "PASS without $1 the migration refuses to finish" || { echo "FAIL without $1: $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; }
    return
  fi
  check
  if grep -qE "^$2[ :]" <<< "$FAILS"; then echo "PASS without $1 the tests fail ($2)"; else echo "FAIL without $1 the tests do not see it"; bad=1; fi
}
broken "taking the notice before the usual one"  "B1"  's/^   WHERE id = NEW.id AND delivery_recipient_notified_at IS NULL;/   WHERE false;/'
broken "the test account"                        "B5"  's/^  IF COALESCE\(v_test, true\) THEN/  IF false THEN/'
broken "each message on its own"                 "B7"  's/^      CONTINUE;/      EXIT;/'
broken "the link that nobody else writes"        "D3"  's/^  NEW.share_token := OLD.share_token;/  NULL;/'
broken "who was already notified"                "D3"  's/^     AND OLD.delivery_recipient_notified_at IS NULL THEN/     THEN/'
broken "the setting of the functions"            "D5"  "s/^  IF COALESCE\(current_setting\('app.business_link'.*THEN/  IF false THEN/"
broken "clearing that setting"                   "D7"  "s/^  PERFORM set_config\('app.business_link', '', true\);//; s/^  UPDATE public.rides SET share_token = NULL, share_token_expires_at = NULL WHERE id = p_ride_id;/  UPDATE public.rides SET share_token = NULL, share_token_expires_at = NULL WHERE id = p_ride_id; PERFORM set_config('app.business_link', p_ride_id::text, true);/"
broken "remembering a dead link"                 "D21 no other ride takes a dead link, revoke" 's/^    INSERT INTO public.retired_share_tokens.*$//'
broken "asking for it on a new ride"             "D22 nor is one born with it, revoke" 's/^  BEFORE INSERT OR UPDATE OF share_token ON public.rides/  BEFORE UPDATE OF share_token ON public.rides/'
broken "the company the ride had"                "E5b" 's/^  WHEN \(\(OLD.corporate_account_id IS NOT NULL OR NEW.corporate_account_id IS NOT NULL\)/  WHEN ((NEW.corporate_account_id IS NOT NULL)/'
broken "the REVOKE of the dead links"            "is open to a client" 's/^REVOKE ALL ON public.retired_share_tokens.*$//'
broken "the limit a day"                         "D16" 's/, p_a_day, 86400\)/, 300, 86400)/'
broken "counting only what goes out"              "D16b" "s/^  RETURN public._business_recipient_sms\(p_ride_id, 'link', 3\);/  IF NOT (SELECT l.allowed FROM public.check_rate_limit('early:' || p_ride_id, 3, 86400) l) THEN RETURN 'too_many'; END IF; RETURN public._business_recipient_sms(p_ride_id, 'link', 3);/"
broken "the usual message held back"             "B10 with the holds unreadable the usual message does not go, nor the name of anybody, 1" "/'lookup_failed',/,/END;/ s/^  END;/    RETURN NEW;\n  END;/"
broken "the message without the name"            "B10 with the holds unreadable the usual message does not go, nor the name of anybody, 2" 's/^    v_name := NULL;/    RAISE;/'
broken "the net under the message"               "B14" "/^EXCEPTION WHEN OTHERS THEN$/,/^  RETURN NEW;/ s/^  RETURN NEW;/  RAISE;/"
broken "the net under the link"                   "B11 drivers accept and finish it, and it is on record, 2" 's/^    v_shipment := true;/    RAISE;/'
broken "keeping the link when it cannot tell"     "B13" 's/^    v_shipment := true;/    v_shipment := false;/'
broken "the refusal to an app"                   "E1"  "s/^  IF current_user IN \('anon', 'authenticated'\) THEN/  IF false THEN/"
broken "who asks for the name"                   "N3"  's/^  IF v_uid IS NULL OR NOT public.is_admin\(\) THEN/  IF v_uid IS NULL THEN/'
broken "one's own company"                       "N4"  's/^  IF public.corp_is_creator\(p_account_id\) OR EXISTS/  IF false AND EXISTS/'
broken "the characters of the name"              "N6"  "s/ &''-\]\{0,28\}/ \&.@:\/!''-]{0,28}/"
broken "the caller's own rights in the guard"    "must run as its caller" '/^CREATE OR REPLACE FUNCTION public.tg_rides_business_link/,/LANGUAGE/ s/^ RETURNS trigger$/ RETURNS trigger SECURITY DEFINER/'
broken "the REVOKE of the inner functions"       "a client can call" 's/, public._business_link_send\(uuid\) TO service_role;/, public._business_link_send(uuid) TO service_role, authenticated;/; s/^  public._business_link_revoke\(uuid\), public._business_link_renew\(uuid\), public._business_link_send\(uuid\),$/  public._business_link_revoke(uuid), public._business_link_renew(uuid),/'
broken "the trigger of the link"                 "missing or off" 's/^CREATE OR REPLACE TRIGGER trg_share_token_rule/CREATE OR REPLACE TRIGGER trg_other/'

# Two sessions of their own, on the migrated database: the shop revokes the link of a shipment while another ride
# takes it. Whoever gets there first, no ride has a retired link. RACE says what the late one got, how many rides
# have the link and how many times it is retired.
s_() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v VERBOSITY=sqlstate "$@" 2>&1 | tr -d '\r'; }
SHIP=99999999-0000-4000-8000-000000000001; OTHER=99999999-0000-4000-8000-000000000003
race() { local take link; fresh; apply "$1" || { cat "$TMP/apply.err"; exit 1; }
  db -c "SELECT public.accept('$SHIP')" >/dev/null || exit 2
  link="$(db -c "SELECT public.token('$SHIP')")"
  take="UPDATE public.rides SET share_token = '$link' WHERE id = '$OTHER' RETURNING 'taken'"
  if [ "$2" = revoke_first ]; then
    s_ -c BEGIN -c "SELECT public._business_link_revoke('$SHIP')" -c "SELECT pg_sleep(0.6)" -c COMMIT > "$TMP/revoke" & sleep 0.2
    s_ -c "$take" > "$TMP/take"; wait $!
  else  # the ride that takes it has already looked, and is about to write
    db -c "CREATE FUNCTION public.slow() RETURNS trigger LANGUAGE plpgsql AS \$\$ BEGIN PERFORM pg_sleep(0.6); RETURN NEW; END \$\$;
           CREATE TRIGGER zz_slow BEFORE UPDATE ON public.rides FOR EACH ROW WHEN (NEW.id = '$OTHER') EXECUTE FUNCTION public.slow();" >/dev/null || exit 2
    s_ -c "$take" > "$TMP/take" & sleep 0.2
    s_ -c "SELECT public._business_link_revoke('$SHIP')" > "$TMP/revoke"; wait $!
  fi
  RACE="$(grep -oE 'taken|P0001|23505' "$TMP/take") $(grep -c revoked "$TMP/revoke") $(db -c "SELECT (SELECT count(*) FROM public.rides WHERE share_token = '$link') || ' ' || (SELECT count(*) FROM public.retired_share_tokens WHERE token = '$link')")"
}
race "$MIG" revoke_first
[ "$RACE" = "P0001 1 0 1" ] && echo "PASS a link taken while the shop revokes it is refused" || { echo "FAIL a link taken while the shop revokes it: $RACE"; bad=1; }
race "$MIG" take_first
[ "$RACE" = "23505 1 0 1" ] && echo "PASS a link revoked while another ride takes it stays retired" || { echo "FAIL a link revoked while another ride takes it: $RACE"; bad=1; }
for side in OLD NEW; do
  sed -E "s/^ *PERFORM pg_advisory_xact_lock\(hashtextextended\('share_token:' \|\| $side\.share_token.*$//" "$MIG" > "$TMP/broken.sql"
  cmp -s "$MIG" "$TMP/broken.sql" && { echo "could not take out the lock on $side" >&2; exit 2; }
  for order in revoke_first take_first; do race "$TMP/broken.sql" "$order"
    [ "$RACE" = "taken 1 1 1" ] && echo "PASS without the lock on $side, $order gives a retired link to another ride" || { echo "FAIL without the lock on $side, $order: $RACE"; bad=1; }
  done
done

# The charge of production answers with the link of the ride (00831). With the body before, K1 and K2 see it.
charge() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB" >&2; exit 2; }
  (cd "$DIR" && db -v link="$1" -f charge.sql) >/dev/null || { echo "charge.sql failed" >&2; exit 2; }
  db -c "CREATE SCHEMA rehearsal; CREATE TABLE rehearsal._t_fail (name text NOT NULL, detail text)" -f "$DIR/../00845/helper.sql" >/dev/null || exit 2
  apply "$MIG" || { echo "FAIL it does not apply on the real tables"; cat "$TMP/apply.err"; exit 1; }
  db -f "$DIR/charge-tests.sql" >/dev/null || { echo "charge-tests.sql failed" >&2; exit 2; }
  FAILS=$(db -c "SELECT name || coalesce(': ' || detail, '') FROM rehearsal._t_fail ORDER BY name COLLATE \"C\"") || exit 2
  FAILS=${FAILS//$'\r'/}
}
charge now
[ "$(db -c "SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.complete_ride_and_pay(uuid,uuid,integer,integer)'::regprocedure")" = e94fc0e15abaf913e2f418d688c15202 ] \
  || { echo "the charge is not production's" >&2; exit 2; }
report "charge: " && echo "PASS a shipment is charged, and the answer says its link, with production's complete_ride_and_pay" || bad=1
charge before
if grep -q "^K1 " <<< "$FAILS" && grep -q "^K2 " <<< "$FAILS"; then echo "PASS with the body before 00831 the tests fail (K1, K2)"; else echo "FAIL the tests do not see the body before 00831"; bad=1; fi

# A live body nobody knows stops the migration.
fresh
db -c "SET ROLE tricigo_owner; DO \$m\$ BEGIN EXECUTE replace(pg_get_functiondef('public.get_public_delivery_by_token(text)'::regprocedure), 'dp.rating_avg', 'NULL::numeric'); END \$m\$" >/dev/null || exit 2
if apply "$MIG"; then echo "FAIL an unknown live body is patched"; bad=1
elif grep -q "unknown body" "$TMP/apply.err"; then echo "PASS an unknown live body stops the migration"; else echo "FAIL $(grep -m1 ERROR "$TMP/apply.err")"; bad=1; fi
[ "$bad" -eq 0 ] && echo PASS
exit "$bad"
