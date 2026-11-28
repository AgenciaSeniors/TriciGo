#!/usr/bin/env bash
# Rehearsal runner for migration 00709 (driver documents are not rewritten after review, TG-25).
# Local Postgres 16 or 17, no Supabase stack.
#   supabase/tests/00709/run.sh none
#       -> scaffold + seed + tests (RED: a driver can rewrite their reviewed file through Storage,
#          and the documents whose file changed are still approved)
#   supabase/tests/00709/run.sh supabase/migrations/00709_driver_docs_write_once.sql
#       -> scaffold + seed + migration x2 (idempotency) + tests (GREEN), then the negative tests of
#          the checks and a CRLF copy, each on a fresh database.
# Everything the migration runs, it runs as postgres, the scaffold's non-superuser owner. The
# driver's probes run as authenticated, under RLS.
# Env: PGBIN (default /usr/lib/postgresql/16/bin), PGPORT (5433), PGHOST (127.0.0.1), PGUSER
# (pgtest, a superuser), PYTHON (python3).
# Exit 0 pass, 1 a check or the migration failed, 2 the rehearsal could not run.
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: run.sh none|<migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PY="${PYTHON:-python3}"
CONN="-h ${PGHOST:-127.0.0.1} -p ${PGPORT:-5433} -U ${PGUSER:-pgtest}"
DB="rehearsal_00709"
P="$BIN/psql $CONN -d $DB -qAt -v ON_ERROR_STOP=1"
PASS=0; FAIL=0
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
val(){ local r; r=$($P -c "$2" 2>&1 | tr -d '\r' | paste -sd';' -); if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
hasv(){ local r; r=$($P -v VERBOSITY=verbose -c "$2" 2>&1 | tr -d '\r' | paste -sd' ' -); if echo "$r" | grep -Eq "$3"; then ok "$1"; else ko "$1" "no /$3/ in: $r"; fi; }
as(){ printf "SET LOCAL request.jwt.claim.sub = '%s'; SET LOCAL ROLE authenticated;" "$1"; }

DRIVER_A=a0000000-0000-4000-8000-0000000000d1
DP_A=d0000000-0000-4000-8000-0000000000a1
DP_B=d0000000-0000-4000-8000-0000000000b2
Q1="driver-docs/$DP_A/drivers_license/1760000000000-q1.jpg"
NEW_A="driver-docs/$DP_A/drivers_license/1760000000001-new.jpg"
B_FILE="driver-docs/$DP_B/drivers_license/1760000000001-new.jpg"

# build DBNAME: a fresh database with the scaffold and the seed
build(){
  local p="$BIN/psql $CONN -d $1 -qAt -v ON_ERROR_STOP=1"
  $BIN/psql $CONN -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1" >/dev/null || { echo "could not create $1"; exit 2; }
  $p -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  $p -f "$DIR/seed.sql" >/dev/null || { echo "seed failed"; exit 2; }
}
drop_db(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" >/dev/null 2>&1; }

echo "== build =="
build "$DB"
val "S0 base: storage.objects has the 00210 UPDATE policy" \
  "SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'driver_documents_update'" "1"

if [ "$MIG" != "none" ]; then
  echo "== apply migration (1st, one transaction, as postgres) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass 1)"; exit 1; }
  echo "== apply migration (2nd, idempotency) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass 2, not idempotent)"; exit 1; }
fi

echo "== a driver cannot rewrite a file through the Storage API =="
val "R1 UPDATE of a reviewed file in their own folder changes no row" \
  "BEGIN; $(as $DRIVER_A) WITH u AS (UPDATE storage.objects SET metadata = '{\"x\": 1}' WHERE bucket_id = 'driver-documents' AND name = '$Q1' RETURNING 1)
   SELECT count(*) FROM u; ROLLBACK;" "0"
hasv "R2 an upsert onto the reviewed file is refused" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$Q1')
   ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = '{\"x\": 1}'; ROLLBACK;" "42501"
val "R3 a rename onto another name in their folder changes no row" \
  "BEGIN; $(as $DRIVER_A) WITH u AS (UPDATE storage.objects SET name = '$NEW_A' WHERE bucket_id = 'driver-documents' AND name = '$Q1' RETURNING 1)
   SELECT count(*) FROM u; ROLLBACK;" "0"
val "R4 a DELETE of their own file changes no row" \
  "BEGIN; $(as $DRIVER_A) WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'driver-documents' AND name = '$Q1' RETURNING 1)
   SELECT count(*) FROM d; ROLLBACK;" "0"
hasv "R5 a plain INSERT onto the existing name fails as a duplicate (control)" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$Q1'); ROLLBACK;" "23505"
val "R6 a new file in their own folder still goes in (control: the INSERT policy stays)" \
  "BEGIN; $(as $DRIVER_A) WITH i AS (INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$NEW_A') RETURNING 1)
   SELECT count(*) FROM i; ROLLBACK;" "1"
hasv "R7 a file in another driver's folder is refused (control)" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$B_FILE'); ROLLBACK;" "42501"
val "R8 they still see their own files (control: the SELECT policy stays)" \
  "BEGIN; $(as $DRIVER_A) SELECT count(*) FROM storage.objects WHERE bucket_id = 'driver-documents'; ROLLBACK;" "4"
val "R9 their own avatar is still theirs to update (another bucket is left alone)" \
  "BEGIN; $(as $DRIVER_A) WITH u AS (UPDATE storage.objects SET metadata = '{\"x\": 1}' WHERE bucket_id = 'avatars' RETURNING 1)
   SELECT count(*) FROM u; ROLLBACK;" "1"
val "R10 the policies left on the bucket: insert and select" \
  "SELECT string_agg(policyname, ',' ORDER BY policyname COLLATE \"C\") FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND coalesce(qual, '') || coalesce(with_check, '') LIKE '%driver-documents%'" \
  "driver_documents_insert,driver_documents_select"

echo "== the documents whose file changed after review go back to pending =="
val "D1 still approved: the ones reviewed after their last change" \
  "SELECT string_agg(right(id::text, 2), ',' ORDER BY id) FROM public.driver_documents WHERE is_verified" "03,05,06,f1"
val "D2 reopened: d1 (a later row), d2 (the object changed), d7 (no verified_at, object changed)" \
  "SELECT string_agg(right(id::text, 2), ',' ORDER BY id) FROM public.driver_documents
   WHERE id IN ('dd000000-0000-4000-8000-000000000001', 'dd000000-0000-4000-8000-000000000002', 'dd000000-0000-4000-8000-000000000007')
     AND NOT is_verified AND verified_by IS NULL AND verified_at IS NULL AND rejection_reason IS NULL" "01,02,07"
val "D3 a rejected document keeps its rejection and reviewer" \
  "SELECT rejection_reason || '|' || (verified_by IS NOT NULL) FROM public.driver_documents WHERE id = 'dd000000-0000-4000-8000-000000000008'" \
  "Foto borrosa|true"
val "D4 one admin_actions row per reopened document, as the platform account, once" \
  "SELECT count(*) || '|' || string_agg(right(target_id, 2), ',' ORDER BY target_id) || '|' || bool_and(admin_id = '00000000-0000-0000-0000-000000000001'
          AND action = 'reopen_document' AND target_type = 'driver_document')
   FROM public.admin_actions" "3|01,02,07|true"
val "D5 the log keeps the review the document had" \
  "SELECT (old_values->>'is_verified') || '|' || (old_values->>'verified_by') || '|' || ((old_values->>'verified_at')::timestamptz = '2026-07-02 10:00+00')
   FROM public.admin_actions WHERE target_id = 'dd000000-0000-4000-8000-000000000001'" \
  "true|a0000000-0000-4000-8000-0000000000a1|true"
val "D6 the log says why, and which file" \
  "SELECT reason || '|' || (new_values->>'storage_path') FROM public.admin_actions WHERE target_id = 'dd000000-0000-4000-8000-000000000002'" \
  "00709 (TG-25): el archivo cambió después de la revisión|driver-docs/$DP_A/drivers_license/IMG_2.jpg"

if [ "$MIG" != "none" ]; then
  echo "== negative tests of the checks (fresh database, nothing applied) =="
  NEG="${DB}_neg"; build "$NEG"
  PN="$BIN/psql $CONN -d $NEG -qAt -v ON_ERROR_STOP=1"
  r=$($PN -1 -c "SET ROLE postgres; CREATE POLICY own_delete ON storage.objects FOR DELETE TO authenticated USING (owner = auth.uid());" \
        -f "$MIG" 2>&1 | tr -d '\r')
  if echo "$r" | grep -q "00709: a client can still rewrite or delete files in driver-documents through own_delete (DELETE)"; then
    ok "G1 a DELETE policy that names no bucket stops the migration"; else ko "G1 bucket-less DELETE" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; CREATE POLICY dd_rewrite ON storage.objects FOR UPDATE TO public USING (bucket_id = 'driver-documents');" \
        -f "$MIG" 2>&1 | tr -d '\r')
  if echo "$r" | grep -q "00709: a client can still rewrite or delete files in driver-documents through dd_rewrite (UPDATE)"; then
    ok "G2 another UPDATE policy on the bucket stops the migration"; else ko "G2 other UPDATE policy" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; DROP POLICY driver_documents_select ON storage.objects;" -f "$MIG" 2>&1 | tr -d '\r')
  if echo "$r" | grep -q "00709: driver_documents_select is missing"; then
    ok "G3 a missing SELECT policy stops the migration"; else ko "G3 missing select" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; DROP POLICY driver_documents_update ON storage.objects;
        $(sed -n '/^-- Checks -/,$p' "$MIG")" 2>&1 | tr -d '\r')
  if echo "$r" | grep -q "00709: an approved document whose file changed after its review is still approved"; then
    ok "G4 the checks see an approved document whose file changed"; else ko "G4 reopen check" "$r"; fi
  r=$($PN -1 -c "SET ROLE postgres; $(sed -n '/^-- Checks -/,$p' "$MIG")" 2>&1 | tr -d '\r')
  if echo "$r" | grep -q "00709: storage.objects still has driver_documents_update"; then
    ok "G5 the checks see the UPDATE policy"; else ko "G5 policy check" "$r"; fi
  r=$($PN -c "SELECT count(*) FROM public.admin_actions" 2>&1 | tr -d '\r')
  if [ "$r" = "0" ]; then ok "G6 a stopped migration leaves nothing behind"; else ko "G6 rollback" "admin_actions has [$r] rows"; fi
  drop_db "$NEG"

  echo "== CRLF copy on a fresh database =="
  CRLF="$(mktemp)"
  "$PY" -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n'); open(sys.argv[2],'wb').write(d.replace(b'\n',b'\r\n'))" "$MIG" "$CRLF"
  XDB="${DB}_crlf"; build "$XDB"
  PX="$BIN/psql $CONN -d $XDB -qAt -v ON_ERROR_STOP=1"
  if $PX -1 -c "SET ROLE postgres" -f "$CRLF" >/dev/null 2>&1; then
    r=$($PX -c "SELECT (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND policyname = 'driver_documents_update')
                 || '|' || (SELECT count(*) FROM public.admin_actions)
                 || '|' || (SELECT reason FROM public.admin_actions LIMIT 1)" | tr -d '\r')
    if [ "$r" = "0|3|00709 (TG-25): el archivo cambió después de la revisión" ]; then
      ok "X1 a CRLF copy applies the same"; else ko "X1 CRLF" "got [$r]"; fi
  else
    ko "X1 CRLF" "the CRLF copy did not apply: $($PX -1 -c "SET ROLE postgres" -f "$CRLF" 2>&1 | tr -d '\r' | tail -3)"
  fi
  rm -f "$CRLF"
  drop_db "$XDB"
fi

drop_db "$DB"
echo
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
