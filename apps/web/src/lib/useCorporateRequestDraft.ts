'use client';

// TG-273: the draft of one company request form (web). See
// packages/api/src/services/corporate-request-flow.ts.
//
// - One draft per form instance and owner: every send of this form uses the
//   same request id, even after another tab dropped the stored pointer.
// - checking stays true until the stored pointer was looked up, so the form is
//   not offered (or editable) before a request the server already has.
// - submit() answers null when the form was unmounted, the owner changed or
//   another account is signed in by the time the answer arrives: a late
//   answer is never shown and never drops the pointer, so the owner recovers
//   it on the next mount.
// - recovered is only the current owner's: a recovery of a previous owner is
//   never returned after the owner changed.
// - shownAccountId: the request the page already shows (a rejected one that
//   can be sent again). A pointer to it is dropped and the form starts a new
//   request.
// - live: the owner is the one signed in. When they come back, the stored
//   request is looked up again: one sent before they left may have arrived,
//   and its answer was not shown to whoever was there.
import { useEffect, useRef, useState } from 'react';
import type { CorporateRequestDraft, CorporateRequestOutcome } from '@tricigo/api';
import { corporateRequests } from '@/lib/corporateRequests';

type SubmitParams = Parameters<CorporateRequestDraft['submit']>[0];

export function useCorporateRequestDraft(
  owner: string | null | undefined,
  { shownAccountId, live = true }: { shownAccountId?: string | null; live?: boolean } = {},
) {
  const holder = useRef<{ owner: string; draft: CorporateRequestDraft } | null>(null);
  if (owner && holder.current?.owner !== owner) holder.current = { owner, draft: corporateRequests.draft(owner) };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The owner whose stored pointer was already looked up.
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const checking = !!owner && checkedFor !== owner;
  const [found, setFound] = useState<CorporateRequestOutcome | null>(null);
  const recovered = found && owner && found.ownerId === owner ? found : null;
  const [corrupt, setCorrupt] = useState(false);
  const shownRef = useRef(shownAccountId);
  shownRef.current = shownAccountId;

  useEffect(() => {
    if (!owner || !live || !holder.current) return;
    const draft = holder.current.draft;
    let alive = true;
    void (async () => {
      const result = await draft.recover();
      if (!alive) return;
      if (result.kind === 'found' && shownRef.current && result.outcome.accountId === shownRef.current) {
        await draft.release(result.outcome.accountId);
      } else if (result.kind === 'found') {
        setFound(result.outcome);
      } else if (result.kind === 'corrupt') {
        setCorrupt(true);
      }
      if (alive) setCheckedFor(owner);
    })();
    return () => {
      alive = false;
      setCheckedFor(null);
    };
  }, [owner, live]);

  const submit = async (params: SubmitParams): Promise<CorporateRequestOutcome | null> => {
    const current = holder.current;
    if (!current) return null;
    const outcome = await current.draft.submit(params);
    if (!outcome || !mounted.current || holder.current !== current) return null;
    if (outcome.ownerId !== current.owner) return null;
    return outcome;
  };

  return { checking, recovered, corrupt, submit };
}
