#!/usr/bin/env bash
# Mutants of migration 00821: each one breaks the migration in one way, and run.sh must notice.
#   supabase/tests/00821/mutants.sh [migration file]
# The helpers are created as written, so a wrong helper must be seen by tests.sql. A wrong patch of a
# push ends on another md5, which the migration itself refuses. A broken check must be seen by the
# cases of run.sh. Exit 0 every mutant was caught, 1 one survived, 2 it could not run (the migration
# itself must pass first). Connection: as run.sh. Six mutants at a time, each in its own database.
# CI does not run this file.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-$(echo "$DIR"/../../migrations/00821_*.sql)}"
TMP="$(mktemp -d)" || exit 2
trap 'rm -rf "$TMP"' EXIT
SRC=$(cat "$MIG") || exit 2
n=0; survived=0

bash "$DIR/run.sh" "$MIG" >"$TMP/base.log" 2>&1 || { cat "$TMP/base.log"; echo "the migration must pass run.sh before its mutants run" >&2; exit 2; }

# mutant <name> <from> <to>: a copy of the migration with the text replaced; it must be there exactly once.
mutant() {
  local name="$1" from="$2" to="$3" rest text="$SRC"
  rest="${text/"$from"/}"
  [ "$rest" != "$text" ] || { echo "'$name' changes nothing: the text is not in the migration: $from" >&2; exit 2; }
  [ "${rest/"$from"/}" = "$rest" ] || { echo "'$name' is ambiguous: the text is there twice: $from" >&2; exit 2; }
  n=$((n + 1))
  local at="$TMP/00821_m$n"
  mkdir "$at" && cp "$DIR"/run.sh "$DIR"/*.sql "$DIR"/*.psv "$at/" && printf '%s\n' "${text/"$from"/"$to"}" > "$at/migration" || exit 2
  printf '%s' "$name" > "$at/name"
  { bash "$at/run.sh" "$at/migration" >"$at/log" 2>&1; echo $? > "$at/rc"; } &
  [ $((n % 6)) -ne 0 ] || wait
}

mutant 'the partner discount is not paid back' ' OR COALESCE(p_ride.partner_discount_cup, 0) > 0' ''
mutant 'a promo code is not paid back' 'p_ride.promo_code_id IS NOT NULL OR ' ''
mutant 'any discount is paid back' 'WHEN p_ride.promo_code_id IS NOT NULL' 'WHEN true OR p_ride.promo_code_id IS NOT NULL'
mutant 'a partner discount with a shared ride is not paid back' 'COALESCE(p_ride.partner_discount_cup, 0) > 0
' 'COALESCE(p_ride.partner_discount_cup, 0) > COALESCE(p_ride.shared_ride_discount_cup, 0)
'
mutant 'more than the fare is paid back' 'LEAST(COALESCE(p_ride.discount_amount_cup, 0), COALESCE(p_ride.estimated_fare_cup, 0))' 'COALESCE(p_ride.discount_amount_cup, 0)'
mutant 'the shared-ride discount is paid back' '                  - COALESCE(p_ride.shared_ride_discount_cup, 0), 0)' '                  - 0, 0)'
mutant 'a split TriciCoin ride says CUP' "IN ('tricicoin', 'corporate') THEN" "IN ('tricicoin', 'corporate') AND NOT p_ride.is_split THEN"
mutant 'a mixed ride says TriciCoin' "IN ('tricicoin', 'corporate') THEN" "IN ('tricicoin', 'corporate', 'mixed') THEN"
mutant 'a delivery says CUP' "IN ('tricicoin', 'corporate') THEN" "IN ('tricicoin', 'corporate') AND p_ride.ride_mode <> 'cargo' THEN"
mutant 'a split ride in cash says TriciCoin' "IN ('tricicoin', 'corporate') THEN" "IN ('tricicoin', 'corporate') OR p_ride.is_split THEN"
mutant 'a corporate ride says CUP' "IN ('tricicoin', 'corporate') THEN" "= 'tricicoin' THEN"
mutant 'every ride says CUP' "THEN ' TriciCoin' ELSE ' CUP' END" "THEN ' CUP' ELSE ' CUP' END"
mutant 'the amount loses its commas' "'FM999,999,999,990'" "'FM999999999990'"
mutant 'the push shows the gross fare' 'GREATEST(COALESCE(p_ride.estimated_fare_cup, 0) - COALESCE(p_ride.discount_amount_cup, 0), 0)' 'COALESCE(p_ride.estimated_fare_cup, 0)'
mutant 'the words are cut' "' de promoción, los paga TriciGo'" "' de promoción'"
mutant 'a ride with no discount keeps the old text' 'SELECT public._ride_amount_text(p_ride,
' "SELECT CASE WHEN p_ride.discount_amount_cup > 0 THEN '' END || public._ride_amount_text(p_ride,
"
mutant 'the offer body has no length budget' ", 100, 51);" ", 200, 51);"
mutant 'the offer cuts the address sooner' ", 100, 51);" ", 100, 50);"
mutant 'the support body has no length budget' ", 100, 60);" ", 200, 60);"
mutant 'the support push cuts the address sooner' ", 100, 60);" ", 100, 59);"
mutant 'the address may vanish' 'p_tail), 15))' 'p_tail), 5))'
mutant 'no ellipsis where the address is cut' "|| '…' END" "END"
mutant 'a failing offer text loses the push' "EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[_offer_push_body]" "EXCEPTION WHEN division_by_zero THEN
  RAISE WARNING '[_offer_push_body]"
mutant 'a failing support text loses the push' "EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[_assign_push_body]" "EXCEPTION WHEN division_by_zero THEN
  RAISE WARNING '[_assign_push_body]"
mutant 'a client can run a helper' 'REVOKE ALL ON FUNCTION public._push_fit(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;' ''
mutant 'the offer push is not wired' '  v_body := COALESCE(public._offer_push_body(v_ride, v_trip_km), v_body);' '  v_body := v_body;'
mutant 'the support push is not wired' "|| COALESCE(public._assign_push_body(v_ride),  -- 00821" "|| COALESCE(NULL::text,  -- 00821"
mutant 'the search_path is not checked' "       OR NOT ('search_path=public, pg_catalog' = ANY (COALESCE(v_fn.proconfig, '{}')))" ''
mutant 'SECURITY DEFINER is not checked' ' OR NOT v_fn.prosecdef' ''
mutant 'the owner of the pushes is not checked' "pg_get_userbyid(v_fn.proowner) <> 'postgres' OR " ''
mutant 'the grants of the offer push are not checked' "     OR has_function_privilege('authenticated', 'public.notify_driver_new_offer()', 'EXECUTE')" ''
mutant 'the grants of the assignment are not checked' "     OR has_function_privilege('anon', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')" ''
mutant 'the assignment may lose its grant' "     OR NOT has_function_privilege('authenticated', 'public.admin_assign_ride_to_driver(uuid,uuid,text)', 'EXECUTE')" ''
mutant 'a card payment says TriciCoin' "IN ('tricicoin', 'corporate') THEN" "IN ('tricicoin', 'corporate', 'stripe') THEN"
mutant 'other settings are refused' "(SELECT count(*) FROM unnest(v_fn.proconfig) c WHERE c LIKE 'search_path=%') <> 1" "array_length(v_fn.proconfig, 1) <> 1"
mutant 'the body of 00816 is not known' "'71499ed45801a9d1fa7f3140ef9b4691', '76058720386155402c9f2786ad449202'" "'71499ed45801a9d1fa7f3140ef9b4691', 'unknown'"
mutant 'the owner of the helpers is not checked' "AND has_function_privilege('postgres', p.oid, 'EXECUTE')) <> 6" ') <> 6'
mutant 'the CRLF clean-up is gone' 'EXECUTE replace(pg_get_functiondef(r.oid), chr(13), '"''"');' 'NULL;'

wait
for i in $(seq 1 "$n"); do
  at="$TMP/00821_m$i"
  # Only run.sh's own "the migration is wrong" counts: anything else is a run that never tested it.
  case "$(cat "$at/rc" 2>/dev/null)" in
    0) survived=$((survived + 1)); echo "SURVIVED $i: $(cat "$at/name")" ;;
    1) echo "caught   $i: $(cat "$at/name")" ;;
    *) cat "$at/log" >&2; echo "'$(cat "$at/name")' could not run" >&2; exit 2 ;;
  esac
done
echo "$((n - survived)) of $n mutants caught"
[ "$survived" -eq 0 ]
