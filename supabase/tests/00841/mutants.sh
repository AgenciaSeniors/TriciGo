#!/usr/bin/env bash
# Mutants of migration 00841: each one breaks the migration in one way, and run.sh must notice.
#   supabase/tests/00841/mutants.sh [migration file]
# "body" mutants install a wrong function. The migration refuses its own wrong body first (its final
# md5), and that refusal is checked here; then the mutant's md5 is written in, so tests.sql is what
# must see the wrong text. "guard" mutants break a check of the migration: the N cases must see them.
# Exit 0 every mutant was caught, 1 one survived, 2 it could not run (the migration itself must pass
# first). Connection: as run.sh. CI does not run this file; run it after changing the migration.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:-$(echo "$DIR"/../../migrations/00841_*.sql)}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
TMP="$(mktemp -d)" || exit 2
trap 'rm -rf "$TMP"' EXIT
SRC=$(cat "$MIG") || exit 2
OLD_MD5=$(sed -nE "s/.*c_new_md5 +constant text := '([0-9a-f]{32})'.*/\1/p" "$MIG")
JOBS=4
n=0

"$DIR/run.sh" "$MIG" >"$TMP/base.log" 2>&1 || { cat "$TMP/base.log"; echo "the migration must pass run.sh before its mutants run" >&2; exit 2; }

# mutant <kind> <name> <from> <to> [<from> <to> ...]: a copy of the migration with the texts replaced.
# Each text must be there exactly once. A copy of this folder per mutant gives each one its own database;
# the copies sit in a tree like the repository's, because the scaffold and the checks include 00815's.
mkdir -p "$TMP/supabase/tests" "$TMP/supabase/migrations" && cp -r "$DIR/../00815" "$TMP/supabase/tests/" \
  && cp "$DIR"/../../migrations/00815_*.sql "$TMP/supabase/migrations/" || exit 2
mutant() {
  local kind="$1" name="$2" text="$SRC" rest; shift 2
  while [ $# -gt 0 ]; do
    rest="${text/"$1"/}"
    [ "$rest" != "$text" ] || { echo "'$name' changes nothing: the text is not in the migration: $1" >&2; exit 2; }
    [ "${rest/"$1"/}" = "$rest" ] || { echo "'$name' is ambiguous: the text is there twice: $1" >&2; exit 2; }
    text="${text/"$1"/"$2"}"; shift 2
  done
  n=$((n + 1))
  local at="$TMP/supabase/tests/00841_m$n"
  mkdir "$at" && cp "$DIR"/run.sh "$DIR"/*.sql "$at/" && printf '%s\n' "$text" > "$at/migration" || exit 2
  printf '%s' "$kind" > "$at/kind"; printf '%s' "$name" > "$at/name"
}

RUN='  EXECUTE v_def;'
# The function with one of its own texts changed, on top of the patch.
broken() { printf "  EXECUTE replace(v_def, \$m\$%s\$m\$, \$m\$%s\$m\$);" "$1" "$2"; }

mutant body 'a split ride says the whole fare' 'IF NEW.is_split THEN' 'IF false THEN'
mutant body 'the amount in the text is still the fare' "'to_char(v_paid_cup, '" "'to_char(NEW.final_fare_cup, '"
mutant body 'every ride reads ride_splits' 'IF NEW.is_split THEN' 'IF true THEN'
mutant body 'an unanswered invitation counts' " AND payment_status = 'paid'" ''
mutant body 'an accepted split nobody charged counts' "payment_status = 'paid'" 'accepted_at IS NOT NULL'
mutant body 'the splits of every ride count' 'WHERE ride_id = NEW.id AND' 'WHERE'
mutant body 'the cash an invitee lacked goes to the rider' 'SUM(ROUND(v_paid_cup * share_pct / 100))' 'SUM(amount_trc)'
mutant body 'the parts are rounded together' 'SUM(ROUND(v_paid_cup * share_pct / 100))' 'ROUND(SUM(v_paid_cup * share_pct / 100))'
mutant body 'the parts are rounded down' 'ROUND(v_paid_cup' 'FLOOR(v_paid_cup'
mutant body 'the push says the part of the others' 'SELECT v_paid_cup - COALESCE' 'SELECT COALESCE'
mutant body 'a split nobody accepted has no amount' 'COALESCE(SUM(ROUND(v_paid_cup * share_pct / 100)), 0)' 'SUM(ROUND(v_paid_cup * share_pct / 100))'
mutant body 'a rider who paid nothing sees a 0' 'IF v_paid_cup > 0 THEN' 'IF v_paid_cup >= 0 THEN'
mutant body 'the 00841 mark is missing' '-- 00841: on a split' '-- on a split'
mutant body 'the 00815 mark is missing' "$RUN" "$(broken '-- 00815: on a ride' '-- on a ride')"
mutant body 'the data says the part, not the fare' "$RUN" "$(broken "'final_fare_cup', NEW.final_fare_cup," "'final_fare_cup', v_paid_cup,")"
mutant body 'a mixed ride says TriciCoin' "$RUN" "$(broken "payment_method = 'tricicoin' THEN" "payment_method IN ('tricicoin', 'mixed') THEN")"
mutant body 'it loses the wait for the commit (00699)' "$RUN" "$(broken 'IF TG_NARGS = 0 THEN' 'IF false THEN')"
mutant body 'it loses the ride as it ended (00699)' "$RUN" "$(broken 'SELECT * INTO NEW FROM public.rides WHERE id = NEW.id;' 'PERFORM 1 FROM public.rides WHERE id = NEW.id;')"
mutant body 'the driver loses the push' "$RUN" "$(broken "IF NEW.status = 'completed' AND NEW.driver_id IS NOT NULL THEN" 'IF false THEN')"

mutant guard 'any body is taken' 'IF v_md5 IS DISTINCT FROM c_old_md5 THEN' 'IF false THEN'
mutant guard 'a body without 00815 is not explained' 'apply 00815 first, or ' ''
mutant guard 'the second run is not recognised' 'IF v_md5 = c_new_md5 THEN' 'IF false THEN'
mutant guard 'the second run writes the function again' $'patched\', c_fn;\n    RETURN;' $'patched\', c_fn;\n    EXECUTE pg_get_functiondef(v_oid); RETURN;'
mutant guard 'the md5 counts carriage returns' "md5(replace(prosrc, chr(13), ''))" 'md5(prosrc)'
mutant guard 'the new body keeps carriage returns' "replace(pg_get_functiondef(v_oid), chr(13), '')" 'pg_get_functiondef(v_oid)'
mutant guard 'the texts of a Windows copy keep carriage returns' "replace(c_to[i], chr(13), '')" 'c_to[i]'
mutant guard 'a missing function is not explained' 'IF v_oid IS NULL THEN' 'IF false THEN'
mutant guard 'anon is not checked' "has_function_privilege('anon', v_fn.oid, 'EXECUTE') OR " ''
mutant guard 'authenticated is not checked' " OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE')" ''
mutant guard 'SECURITY DEFINER is not checked' 'OR NOT v_fn.prosecdef' ''
mutant guard 'the search_path is not checked' "OR v_fn.proconfig IS DISTINCT FROM ARRAY['search_path=public, pg_catalog'] THEN" 'THEN'
mutant guard 'the owner is not checked' "pg_get_userbyid(v_fn.proowner) <> 'postgres' OR NOT" 'NOT'
mutant guard 'a client gets the function' $'END\n$check$;' $'END\n$check$;\nGRANT EXECUTE ON FUNCTION public.notify_ride_status_change() TO authenticated;'

# Runs one mutant and writes "caught" or why not. A body mutant first has to be refused by the
# migration, with the md5 it left; that md5 becomes the one it expects.
judge() {
  local at="$1" rc=0 out md5
  if [ "$(cat "$at/kind")" = body ]; then
    out=$("$at/run.sh" "$at/migration" 2>&1); rc=$?
    md5=$(sed -nE 's/.*ended with md5 ([0-9a-f]{32}), expected.*/\1/p' <<< "$out" | head -1)
    [ "$rc" -eq 1 ] && [ -n "$md5" ] || { echo "the migration did not refuse its own wrong body (exit $rc)" > "$at/verdict"; return; }
    sed -i "s/$OLD_MD5/$md5/g" "$at/migration"
  fi
  rc=0; out=$("$at/run.sh" "$at/migration" 2>&1) || rc=$?
  if [ "$rc" -eq 1 ] && grep -q '^FAIL ' <<< "$out"; then
    echo "caught $(grep -m1 '^FAIL ' <<< "$out" | cut -c6-100)" > "$at/verdict"
  else
    echo "exit $rc: $(tail -1 <<< "$out")" > "$at/verdict"
  fi
}
for i in $(seq 1 "$n"); do
  judge "$TMP/supabase/tests/00841_m$i" &
  [ $((i % JOBS)) -ne 0 ] || wait
done
wait

survived=0
for i in $(seq 1 "$n"); do
  at="$TMP/supabase/tests/00841_m$i"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "SET client_min_messages = warning" -c "DROP DATABASE IF EXISTS \"rehearsal_00841_m$i\" WITH (FORCE)" >/dev/null 2>&1
  verdict=$(cat "$at/verdict" 2>/dev/null || echo "no verdict")
  case "$verdict" in
    caught*) printf 'ok   %-5s %s  [%s]\n' "$(cat "$at/kind")" "$(cat "$at/name")" "${verdict#caught }" ;;
    *) survived=$((survived + 1)); printf 'SURVIVED %-5s %s  [%s]\n' "$(cat "$at/kind")" "$(cat "$at/name")" "$verdict" ;;
  esac
done
echo "$((n - survived)) of $n mutants caught"
[ "$survived" -eq 0 ]
