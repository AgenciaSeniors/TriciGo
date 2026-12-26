-- 00857: a dispute is answered once, and only the team reads its notes (TG-496)
--
-- Plan: docs/superpowers/plans/2026-12-25-tg496-dispute-notices.md. Rehearsal: supabase/tests/00857.
--
-- 1. The answer. tg_ride_disputes_protect_columns let the respondent write again at any time: a
--    second answer replaced the first one, and it moved a resolved dispute back to under_review.
--    Now a client's update is the answer, once, while the dispute is open or under review. The
--    server puts the time and the state. A refusal says why in MESSAGE, which the installed driver
--    app (1.8.1) shows as it is, with a code in DETAIL: dispute_already_answered, dispute_closed,
--    dispute_answer_empty. Admins, ops functions and the service role go on as before.
--
-- 2. The notes. Both parties could read ride_disputes.admin_notes: dispute_select covers the row,
--    and the installed apps and the web ask for every column ("*"), so taking the column's grant
--    away would break their screens (42501). The notes go to ride_dispute_notes, which only the team
--    reads (not whoever of the team is a party of it) and only the server writes; the column stays, always NULL (a CHECK), for those reads.
--    ops_update_dispute writes there, and anonymize_old_rides clears it with the rest of the case.
--
-- Apply it before the panel that reads the table: the panel of today would save notes and show none.
-- ops_update_dispute, anonymize_old_rides and the guard are patched from their live bodies, each
-- with a check of the md5 it expects. A migration that redefines one of them starts from the new
-- body and keeps its lines "00857". Applying it again changes nothing.

SET lock_timeout = '500ms';

CREATE TABLE IF NOT EXISTS public.ride_dispute_notes (
  dispute_id uuid PRIMARY KEY REFERENCES public.ride_disputes(id) ON DELETE CASCADE,
  notes      text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ride_dispute_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_dispute_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ride_dispute_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ride_dispute_notes TO service_role;
DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ride_dispute_notes') THEN
    CREATE POLICY ride_dispute_notes_select_team ON public.ride_dispute_notes
      FOR SELECT TO authenticated USING ((SELECT public.is_ops_staff()) AND NOT EXISTS (
        SELECT 1 FROM public.ride_disputes d
         WHERE d.id = ride_dispute_notes.dispute_id AND (d.opened_by = (SELECT auth.uid()) OR d.respondent_id = (SELECT auth.uid()))));
  END IF;
END
$policy$;

CREATE OR REPLACE FUNCTION pg_temp.m00857_patch(p_fn regprocedure, p_before text, p_after text, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_def text := replace(pg_get_functiondef(p_fn), chr(13), '');
  v_old text := replace(p_old, chr(13), '');
  v_md5 text := (SELECT md5(prosrc) FROM pg_proc WHERE oid = p_fn);
BEGIN
  IF v_md5 = p_after THEN
    RETURN;
  END IF;
  IF v_md5 <> p_before THEN
    RAISE EXCEPTION '00857: % is not the body it was written for (md5 %)', p_fn, v_md5;
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION '00857: the text to replace is not exactly once in %', p_fn;
  END IF;
  EXECUTE replace(v_def, v_old, replace(p_new, chr(13), ''));
  v_md5 := (SELECT md5(prosrc) FROM pg_proc WHERE oid = p_fn);
  IF v_md5 <> p_after THEN
    RAISE EXCEPTION '00857: % did not end as written (md5 %)', p_fn, v_md5;
  END IF;
END
$fn$;

SELECT pg_temp.m00857_patch('public.tg_ride_disputes_protect_columns()', '20b090fe5136655fc54707335566d88a', '522b6dfa25746e3f5a059c2b75f984fd',
$old$  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'under_review' THEN
    NEW.status := OLD.status;
  END IF;
$old$,
$new$  -- 00857: a party only answers: once, and while the dispute waits for it.
  IF OLD.respondent_replied_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'dispute_already_answered',
      MESSAGE = 'Ya respondiste esta disputa. Tu respuesta quedó guardada.';
  END IF;
  IF OLD.status NOT IN ('open', 'under_review') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'dispute_closed',
      MESSAGE = 'Esta disputa ya no espera tu respuesta.';
  END IF;
  IF COALESCE(NEW.respondent_message, '') !~ '[^[:space:]]' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', DETAIL = 'dispute_answer_empty',
      MESSAGE = 'Escribe tu respuesta para poder enviarla.';
  END IF;
  NEW.status                  := 'under_review';
  NEW.respondent_replied_at   := now();
$new$);

SELECT pg_temp.m00857_patch('public.ops_update_dispute(uuid,text,text,text)', '2e5d8314a4757d7ded10787366340ff4', 'e6bd2e3b8514c5c61c122e07a5182a37',
$old$  UPDATE public.ride_disputes SET admin_notes = v_notes WHERE id = v_d.id;
$old$,
$new$  -- 00857: in a table only the team reads, not in the row both parties read.
  INSERT INTO public.ride_dispute_notes (dispute_id, notes) VALUES (v_d.id, v_notes)
  ON CONFLICT (dispute_id) DO UPDATE SET notes = EXCLUDED.notes, updated_at = now();
$new$);

SELECT pg_temp.m00857_patch('public.anonymize_old_rides()', 'aff120be6d5ad951077577052e985ac4', '568c179a10bc1c28e29508c5a0e48980',
$old$    RETURNING d.id
  ) SELECT COUNT(*) INTO v_disputes FROM x;
$old$,
$new$    RETURNING d.id
  ) SELECT COUNT(*) INTO v_disputes FROM x;
  -- 00857: and the team's notes on them.
  UPDATE public.ride_dispute_notes n SET notes = NULL
    FROM public.ride_disputes d
   WHERE d.id = n.dispute_id AND d.ride_id = ANY (v_old)
     AND d.status IN ('resolved_rider', 'resolved_driver', 'closed') AND n.notes IS NOT NULL;
$new$);

-- The notes already written (none in production on 2026-12-25) move, and the column stays empty.
INSERT INTO public.ride_dispute_notes (dispute_id, notes)
SELECT id, admin_notes FROM public.ride_disputes WHERE admin_notes IS NOT NULL
ON CONFLICT (dispute_id) DO NOTHING;
UPDATE public.ride_disputes SET admin_notes = NULL WHERE admin_notes IS NOT NULL;
DO $constraint$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ride_disputes'::regclass AND conname = 'ride_disputes_notes_not_here') THEN
    ALTER TABLE public.ride_disputes ADD CONSTRAINT ride_disputes_notes_not_here CHECK (admin_notes IS NULL);
  END IF;
END
$constraint$;
COMMENT ON COLUMN public.ride_disputes.admin_notes IS '00857: always NULL. Both parties read this row; the notes are in ride_dispute_notes.';

DO $check$
DECLARE
  v_got text;
BEGIN
  -- One policy: to read, for the team, and not for a party of the dispute.
  SELECT string_agg(policyname || ' ' || cmd || ' ' || roles::text || ' ' || (qual LIKE '%is_ops_staff()%')::text
           || ' ' || (qual LIKE '%NOT (EXISTS %' AND qual LIKE '%d.opened_by = %' AND qual LIKE '%d.respondent_id = %')::text, '; ')
    INTO v_got FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ride_dispute_notes';
  IF v_got IS DISTINCT FROM 'ride_dispute_notes_select_team SELECT {authenticated} true true' THEN
    RAISE EXCEPTION '00857: the policies of ride_dispute_notes are not as written: %', v_got;
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.ride_dispute_notes'::regclass)
     OR has_table_privilege('anon', 'public.ride_dispute_notes', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.ride_dispute_notes', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR NOT has_table_privilege('authenticated', 'public.ride_dispute_notes', 'SELECT') THEN
    RAISE EXCEPTION '00857: ride_dispute_notes is open to a client, or closed to the panel';
  END IF;
END
$check$;

RESET lock_timeout;
