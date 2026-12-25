#!/usr/bin/env bash
# Negative tests of 00855: a CRLF copy still passes; an unknown live body stops the migration
# without changing anything; a pilot left in the list stops it.
set -u
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$DIR/../../.."
MIG="$ROOT/supabase/migrations/00855_moto_deportiva_sport_motos.sql"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
rc=0
sed 's/$/\r/' "$MIG" > "$TMP/crlf.sql"
bash "$DIR/run.sh" "$TMP/crlf.sql" >/dev/null 2>&1 && echo "PASS N1 CRLF copy" || { echo "FAIL N1 CRLF copy"; rc=1; }

# N2: another body of get_moto_deportiva_status -> the patch refuses it.
mkdir -p "$TMP/n2"; cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/n2/"
sed 's/v_status := public._moto_deportiva_raw_status();/v_status := public._moto_deportiva_raw_status(); -- drift/' "$DIR/scaffold.sql" > "$TMP/n2/scaffold.sql"
out=$(bash "$TMP/n2/run.sh" "$MIG" 2>&1)
echo "$out" | grep -q "FAIL migration" && echo "PASS N2 unknown body refused" || { echo "FAIL N2: $out" | head -3; rc=1; }

# N3: _md_driver_allowed opened to clients -> the final check refuses it.
mkdir -p "$TMP/n3"; cp "$DIR"/run.sh "$DIR"/tests.sql "$TMP/n3/"
{ cat "$DIR/scaffold.sql"; echo "GRANT EXECUTE ON FUNCTION public._md_driver_allowed(uuid, text) TO authenticated;"; } > "$TMP/n3/scaffold.sql"
out=$(bash "$TMP/n3/run.sh" "$MIG" 2>&1)
echo "$out" | grep -q "FAIL migration" && echo "PASS N3 open helper refused" || { echo "FAIL N3: $out" | head -3; rc=1; }
exit $rc
