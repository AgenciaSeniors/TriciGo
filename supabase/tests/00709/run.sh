#!/usr/bin/env bash
# Rehearsal runner for migration 00709 (driver documents are not rewritten after review, TG-25).
# Local Postgres 16 or 17, no Supabase stack.
#   supabase/tests/00709/run.sh none
#       -> scaffold + seed + tests (RED: a driver can write their reviewed file through Storage,
#          and the documents whose file changed are still approved)
#   supabase/tests/00709/run.sh supabase/migrations/00709_driver_docs_write_once.sql
#       -> scaffold + seed + migration x2 (idempotency) + tests (GREEN), then the negative tests of
#          the checks, a review committed while the migration waits (two sessions) and a CRLF
#          copy, each on a fresh database.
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
# Keep transport/process failures separate from SQL errors expected by checks.
check_rc(){ if [ "$1" -eq 2 ] || [ "$1" -ge 126 ]; then
  echo "could not run check $2 (psql exited $1)" >&2; exit 2
fi; }
ok(){ echo "PASS  $1"; PASS=$((PASS+1)); }
ko(){ echo "FAIL  $1  -- $2"; FAIL=$((FAIL+1)); }
val(){ local r rc=0 CHECK_NAME="$1"; r=$($P -c "$2" 2>&1 | tr -d '\r' | paste -sd';' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if [ "$r" = "$3" ]; then ok "$1"; else ko "$1" "expected [$3], got [$r]"; fi; }
hasv(){ local r rc=0 CHECK_NAME="$1"; r=$($P -v VERBOSITY=verbose -c "$2" 2>&1 | tr -d '\r' | paste -sd' ' -; exit "${PIPESTATUS[0]}") || rc=$?; check_rc "$rc" "$1"; if echo "$r" | grep -Eq "$3"; then ok "$1"; else ko "$1" "no /$3/ in: $r"; fi; }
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
    -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" -c "CREATE DATABASE $1" >/dev/null || { echo "could not create $1" >&2; exit 2; }
  $p -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed" >&2; exit 2; }
  $p -f "$DIR/seed.sql" >/dev/null || { echo "seed failed" >&2; exit 2; }
}
drop_db(){ $BIN/psql $CONN -d postgres -qAt -c "DROP DATABASE IF EXISTS $1 WITH (FORCE)" >/dev/null 2>&1; }

echo "== build =="
build "$DB"
val "S0 base: storage.objects has the 00118 INSERT and the 00210 UPDATE policies" \
  "SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
   AND policyname IN ('driver_documents_insert', 'driver_documents_update')" "2"

if [ "$MIG" != "none" ]; then
  echo "== apply migration (1st, one transaction, as postgres) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass 1)"; exit 1; }
  echo "== apply migration (2nd, idempotency) =="
  $P -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null || { echo "FAIL migration (pass 2, not idempotent)"; exit 1; }
fi

echo "== a driver cannot write in the bucket through the Storage API =="
val "R1 UPDATE of a reviewed file in their own folder changes no row" \
  "BEGIN; $(as $DRIVER_A) WITH u AS (UPDATE storage.objects SET metadata = '{\"x\": 1}' WHERE bucket_id = 'driver-documents' AND name = '$Q1' RETURNING 1)
   SELECT count(*) FROM u; ROLLBACK;" "0"
hasv "R2 an upsert onto the reviewed file is refused" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$Q1')
   ON CONFLICT (bucket_id, name) DO UPDATE SET metadata = '{\"x\": 1}'; ROLLBACK;" "42501"
val "R3 a rename onto another name in their folder changes no row" \
  "BEGIN; $(as $DRIVER_A) WITH u AS (UPDATE storage.objects SET name = '$NEW_A' WHERE bucket_id = 'driver-documents' AND name = '$Q1' RETURNING 1)
   SELECT count(*) FROM u; ROLLBACK;" "0"
val "R4 a DELETE of their own file changes no row (control: there never was a DELETE policy)" \
  "BEGIN; $(as $DRIVER_A) WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'driver-documents' AND name = '$Q1' RETURNING 1)
   SELECT count(*) FROM d; ROLLBACK;" "0"
hasv "R5 a direct INSERT onto the reviewed key is refused by RLS" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$Q1'); ROLLBACK;" "42501"
hasv "R6 a direct INSERT of a new file in their own folder is refused: uploads go through storage-upload" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$NEW_A'); ROLLBACK;" "42501"
hasv "R7 a reviewed key whose object went missing cannot be recreated directly" \
  "BEGIN; DELETE FROM storage.objects WHERE bucket_id = 'driver-documents' AND name = '$Q1';
   $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$Q1'); ROLLBACK;" "42501"
hasv "R8 a file in another driver's folder is refused (control)" \
  "BEGIN; $(as $DRIVER_A) INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', '$B_FILE'); ROLLBACK;" "42501"
val "R9 they still see their own files (control: the SELECT policy stays)" \
  "BEGIN; $(as $DRIVER_A) SELECT count(*) FROM storage.objects WHERE bucket_id = 'driver-documents'; ROLLBACK;" "6"
val "R10 their own avatar is still theirs to update (another bucket is left alone)" \
  "BEGIN; $(as $DRIVER_A) WITH u AS (UPDATE storage.objects SET metadata = '{\"x\": 1}' WHERE bucket_id = 'avatars' RETURNING 1)
   SELECT count(*) FROM u; ROLLBACK;" "1"
val "R11 the only policy left on the bucket is the read one" \
  "SELECT string_agg(policyname, ',' ORDER BY policyname COLLATE \"C\") FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects' AND coalesce(qual, '') || coalesce(with_check, '') LIKE '%driver-documents%'" \
  "driver_documents_select"

echo "== the documents whose file was uploaded again after review go back to pending =="
val "D1 still approved: reviewed after their last upload, a newer approved row, or only updated_at moved" \
  "SELECT string_agg(right(id::text, 2), ',' ORDER BY id) FROM public.driver_documents WHERE is_verified" "02,03,05,06,09,a9,f1"
val "D2 reopened: d1, d7 (no verified_at), d10 and l10a (the second re-upload nobody saw)" \
  "SELECT string_agg(right(id::text, 2), ',' ORDER BY id) FROM public.driver_documents
   WHERE NOT is_verified AND verified_by IS NULL AND verified_at IS NULL AND rejection_reason IS NULL
     AND id IN (SELECT target_id::uuid FROM public.admin_actions)" "01,07,10,b0"
val "D3 a rejected document keeps its rejection and reviewer" \
  "SELECT rejection_reason || '|' || (verified_by IS NOT NULL) FROM public.driver_documents WHERE id = 'dd000000-0000-4000-8000-000000000008'" \
  "Foto borrosa|true"
val "D4 one admin_actions row per reopened document, as the platform account, once" \
  "SELECT count(*) || '|' || bool_and(admin_id = '00000000-0000-0000-0000-000000000001'
          AND action = 'reopen_document' AND target_type = 'driver_document')
   FROM public.admin_actions" "4|true"
val "D5 the log keeps the review the document had" \
  "SELECT (old_values->>'is_verified') || '|' || (old_values->>'verified_by') || '|' || ((old_values->>'verified_at')::timestamptz = '2026-07-02 10:00+00')
   FROM public.admin_actions WHERE target_id = 'dd000000-0000-4000-8000-000000000001'" \
  "true|a0000000-0000-4000-8000-0000000000a1|true"
val "D6 the reopen clears notes and scores, as a new upload, and logs them" \
  "SELECT coalesce(d.verification_notes, '-') || '|' || coalesce(d.face_match_score::text, '-') || '|'
          || (a.old_values->>'verification_notes') || '|' || (a.old_values->>'face_match_score')
   FROM public.driver_documents d JOIN public.admin_actions a ON a.target_id = d.id::text
   WHERE d.id = 'dd000000-0000-4000-8000-000000000010'" \
  "-|-|Coincide con la cédula|0.91"
val "D7 the log says why, and which file" \
  "SELECT reason || '|' || (new_values->>'storage_path') FROM public.admin_actions WHERE target_id = 'dd000000-0000-4000-8000-000000000001'" \
  "00709 (TG-25): el archivo cambió después de la revisión|driver-docs/$DP_A/national_id/IMG_1.jpg"

if [ "$MIG" != "none" ]; then
  echo "== negative tests of the checks (fresh database, nothing applied) =="
  NEG="${DB}_neg"; build "$NEG"
  PN="$BIN/psql $CONN -d $NEG -qAt -v ON_ERROR_STOP=1"
  neg(){ # neg NAME "SETUP SQL" EXPECTED-TEXT
    local r; r=$($PN -1 -c "SET ROLE postgres; $2" -f "$MIG" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
    if echo "$r" | grep -qF "$3"; then ok "$1"; else ko "$1" "$r"; fi; }
  neg "G1 a DELETE policy that names no bucket stops the migration" \
    "CREATE POLICY own_delete ON storage.objects FOR DELETE TO authenticated USING (owner = auth.uid());" \
    "00709: a client could write in storage.objects through a policy 00709 does not know: own_delete (DELETE)"
  neg "G2 another UPDATE policy on the bucket stops the migration" \
    "CREATE POLICY dd_rewrite ON storage.objects FOR UPDATE TO public USING (bucket_id = 'driver-documents');" \
    "does not know: dd_rewrite (UPDATE)"
  neg "G3 a policy that reaches the bucket by exclusion (bucket_id <> 'avatars') stops the migration" \
    "CREATE POLICY not_avatars ON storage.objects FOR DELETE TO authenticated USING (bucket_id <> 'avatars' AND owner = auth.uid());" \
    "does not know: not_avatars (DELETE)"
  neg "G4 a known name redefined to reach driver-documents stops the migration" \
    "CREATE POLICY delivery_photos_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'driver-documents');" \
    "does not know: delivery_photos_insert (INSERT)"
  neg "G5 a missing SELECT policy stops the migration" \
    "DROP POLICY driver_documents_select ON storage.objects;" \
    "00709: driver_documents_select is missing"
  neg "G6 more than 25 documents to reopen stops the migration" \
    "RESET ROLE; INSERT INTO public.driver_documents (driver_id, document_type, storage_path, uploaded_at, is_verified, verified_by, verified_at, mime_type)
       SELECT 'd0000000-0000-4000-8000-0000000000a1', 'national_id', 'driver-docs/d0000000-0000-4000-8000-0000000000a1/national_id/X' || g || '.jpg',
              t, ok, CASE WHEN ok THEN 'a0000000-0000-4000-8000-0000000000a1'::uuid END, CASE WHEN ok THEN '2026-07-02 10:00+00'::timestamptz END, 'image/jpeg'
         FROM generate_series(1, 26) g, (VALUES ('2026-07-01 10:00+00'::timestamptz, true), ('2026-07-10 10:00+00'::timestamptz, false)) v(t, ok);
     SET ROLE postgres;" \
    "00709: would reopen 30 documents, more than the 25 expected"
  # Cross-review R1: a known policy that names only its own bucket but reaches every bucket.
  neg "G9 a known policy widened with OR stops the migration" \
    "RESET ROLE; ALTER POLICY \"Users can update own avatar\" ON storage.objects
       WITH CHECK (bucket_id = 'avatars' OR owner = auth.uid()); SET ROLE postgres;" \
    "does not know: Users can update own avatar (UPDATE)"
  neg "G10 a known policy given to another role stops the migration" \
    "RESET ROLE; ALTER POLICY \"Users can update own avatar\" ON storage.objects TO authenticated, anon; SET ROLE postgres;" \
    "does not know: Users can update own avatar (UPDATE)"
  r=$($PN -1 -c "SET ROLE postgres; $(sed -n '/^-- 3\. Checks -/,$p' "$MIG")" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if echo "$r" | grep -qF "does not know: driver_documents_insert (INSERT), driver_documents_update (UPDATE)"; then
    ok "G7 the checks alone see the two driver policies"; else ko "G7 checks alone" "$r"; fi
  r=$($PN -c "SELECT (SELECT count(*) FROM public.admin_actions) || '|' || (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage'
        AND policyname IN ('driver_documents_insert', 'driver_documents_update'))" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if [ "$r" = "0|2" ]; then ok "G8 a stopped migration leaves nothing behind"; else ko "G8 rollback" "got [$r]"; fi
  drop_db "$NEG"

  # The known definitions are compared as pg_policies prints them with search_path = public. With
  # storage and auth on the path it prints foldername() and uid() unqualified: the check has to set
  # its own path, or it stops a good migration.
  SP="${DB}_sp"; build "$SP"
  search_path_ok=0
  if $BIN/psql $CONN -d $SP -qAt -v ON_ERROR_STOP=1 -1 -c "SET ROLE postgres; SET search_path = storage, auth, public;" -f "$MIG" >/dev/null 2>&1; then
    policy_count=$($BIN/psql $CONN -d $SP -qAt -c "SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND policyname IN ('driver_documents_insert', 'driver_documents_update')"); check_rc "$?" "G11 search_path"
    [ "$policy_count" != "0" ] || search_path_ok=1
  fi
  if [ "$search_path_ok" = 1 ]; then
    ok "G11 the check does not depend on the session's search_path"
  else ko "G11 search_path" "the migration stopped with search_path = storage, auth, public"; fi
  drop_db "$SP"

  echo "== a review committed while the migration waits is kept (two sessions) =="
  RACE="${DB}_race"; build "$RACE"
  PR="$BIN/psql $CONN -d $RACE -qAt -v ON_ERROR_STOP=1"
  # Session 1 re-reviews d1 and holds the row lock for 3 s; the migration starts meanwhile, waits on
  # that row and must not undo the review it did not see.
  $PR -c "BEGIN; UPDATE public.driver_documents SET verified_at = now() WHERE id = 'dd000000-0000-4000-8000-000000000001';
          SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  S1=$!
  sleep 1
  $PR -1 -c "SET ROLE postgres" -f "$MIG" >/dev/null 2>&1; MRC=$?
  wait $S1; check_rc "$?" "RC1 review session"
  r=$($PR -c "SELECT is_verified || '|' || (verified_at > '2026-11-01') || '|' ||
                (SELECT count(*) FROM public.admin_actions WHERE target_id = 'dd000000-0000-4000-8000-000000000001')
              FROM public.driver_documents WHERE id = 'dd000000-0000-4000-8000-000000000001'" 2>&1 | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
  if [ "$MRC" = "0" ] && [ "$r" = "true|true|0" ]; then ok "RC1 the concurrent review stays and is not logged as reopened"
  else ko "RC1 race" "migration exit [$MRC], d1 [$r]"; fi
  drop_db "$RACE"

  echo "== CRLF copy on a fresh database =="
  CRLF="$(mktemp)" || { echo "could not create a temporary file" >&2; exit 2; }; trap 'rm -f "$CRLF"' EXIT
  "$PY" -c "import sys; d=open(sys.argv[1],'rb').read().replace(b'\r\n',b'\n'); open(sys.argv[2],'wb').write(d.replace(b'\n',b'\r\n'))" "$MIG" "$CRLF"
  XDB="${DB}_crlf"; build "$XDB"
  PX="$BIN/psql $CONN -d $XDB -qAt -v ON_ERROR_STOP=1"
  rc=0; $PX -1 -c "SET ROLE postgres" -f "$CRLF" >/dev/null 2>&1 || rc=$?; check_rc "$rc" "the CRLF copy"
  if [ "$rc" -eq 0 ]; then
    r=$($PX -c "SELECT (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND policyname LIKE 'driver_documents_%')
                 || '|' || (SELECT count(*) FROM public.admin_actions)
                 || '|' || (SELECT reason FROM public.admin_actions LIMIT 1)" | tr -d '\r'; exit "${PIPESTATUS[0]}"); check_rc "$?" "r"
    if [ "$r" = "1|4|00709 (TG-25): el archivo cambió después de la revisión" ]; then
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
