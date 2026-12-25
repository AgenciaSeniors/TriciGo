'use client';

// The company request inside /profile/corporate, shown when the person has no
// company account and no request in flight.

import { useEffect, useRef, useState } from 'react';
import type { CorporateRequestOutcome } from '@tricigo/api';
import { CompanyRequestForm, type DraftSession } from '@/components/company/CompanyRequestForm';
import { useCorporateRequestDraft } from '@/lib/useCorporateRequestDraft';

interface Props {
  userId: string;
  /** See CompanyRequestForm. */
  session: DraftSession;
  /**
   * The request the server has, sent now or recovered after a lost response.
   * The page shows it and drops the stored pointer once its status card shows
   * that account (TG-273): a failed status read keeps the confirmation.
   */
  onSubmitted: (outcome: CorporateRequestOutcome) => void;
  /** The request the page already shows (a rejected one): not recovered again. */
  shownAccountId?: string | null;
}

export default function CorporateRequestForm({ userId, session, onSubmitted, shownAccountId }: Props) {
  // The draft belongs to the account that opened the form. The service
  // refuses to send it if the session is now another account or none.
  const [draftOwner] = useState(userId);
  const draft = useCorporateRequestDraft(draftOwner, { shownAccountId, live: session === 'own' });
  const onSubmittedRef = useRef(onSubmitted);
  onSubmittedRef.current = onSubmitted;

  // A request whose response was lost after the server committed, on this
  // route, on /empresas/registro or in another tab: hand it to the page.
  useEffect(() => {
    if (draft.recovered) onSubmittedRef.current(draft.recovered);
  }, [draft.recovered]);

  return <CompanyRequestForm draft={draft} session={session} onSubmitted={onSubmitted} />;
}
