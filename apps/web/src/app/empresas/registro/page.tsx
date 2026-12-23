'use client';

// The public registration of a company (PR-CORP-5, Gap 8). It asks for a
// session, and creates a corporate_accounts row in status='pending' that an
// admin reviews.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CorporateRequestOutcome } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { CompanyRequestForm } from '@/components/company/CompanyRequestForm';
import { RequestResult } from '@/components/company/RequestResult';
import { AccountPage } from '@/components/ui/AccountPage';
import { ButtonLink } from '@/components/ui/Button';
import { Card } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { corporateRequests } from '@/lib/corporateRequests';
import { useCorporateRequestDraft } from '@/lib/useCorporateRequestDraft';
import { useSessionUserId } from '@/lib/useSessionUserId';

export default function EmpresasRegistroPage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  // The account signed in now, followed when the session changes (TG-273).
  const { userId, loading: sessionLoading } = useSessionUserId();
  // The draft belongs to the first account seen filling it. If the session is
  // later another account or none, it is not sent (the service checks) and
  // nothing of it is on the page.
  const [draftOwner, setDraftOwner] = useState<string | null>(null);
  useEffect(() => {
    if (!draftOwner && userId) setDraftOwner(userId);
  }, [draftOwner, userId]);
  // The request as the server has it, once this page shows its confirmation.
  const [result, setResult] = useState<CorporateRequestOutcome | null>(null);
  // This page's draft: one request id for every send from it (TG-273). A
  // request whose response was lost after commit, here, on /profile/corporate
  // or in another tab, comes back as `recovered` before the form is offered.
  const draft = useCorporateRequestDraft(draftOwner);
  // A result is shown only to the account it belongs to, while it is signed
  // in: after another account signs in (or none), the previous one's
  // confirmation is gone and its pointer stays for it to recover (TG-273).
  const own = (o: CorporateRequestOutcome | null) => (o && o.ownerId === userId ? o : null);
  const shown = own(result) ?? own(draft.recovered);
  const changed = !!draftOwner && !sessionLoading && userId !== draftOwner;

  // The pointer is dropped only once this page shows the matching confirmation
  // (and only while its owner is signed in: corporateRequests.confirm checks).
  useEffect(() => {
    if (userId && shown) void corporateRequests.confirm(userId, shown);
  }, [userId, shown]);

  useEffect(() => {
    if (!sessionLoading && !userId && !draftOwner) router.replace('/login?return=/empresas/registro');
  }, [sessionLoading, userId, draftOwner, router]);

  return (
    <AccountPage
      title={t('company_signup.title')}
      back={{ href: '/empresas', label: t('nav.business') }}
      lead={!shown && !changed && <>{t('corporate_form.intro')} {t('company_signup.questions')} <Link href="/contact" className={styles.textLink}>{t('company_signup.contact_us')}</Link>.</>}
    >
      {changed && (
        <div role="status" className={styles.pageNotice}>
          <Card padded><p className={styles.text}>{t('corporate_request.page_session_changed')}</p></Card>
        </div>
      )}
      {!draftOwner ? (
        <WebSkeletonList count={3} />
      ) : shown ? (
        <RequestResult outcome={shown} action={<ButtonLink look="primary" href="/profile/corporate">{t('company_signup.view_request')}</ButtonLink>} />
      ) : (
        <CompanyRequestForm draft={draft} hidden={changed} onSubmitted={setResult}>
          <p className={styles.text}>
            {t('company_signup.consent_before')}{' '}
            <Link href="/terms" className={styles.textLink}>{t('company_signup.consent_terms')}</Link>{' '}
            {t('company_signup.consent_and')}{' '}
            <Link href="/privacy" className={styles.textLink}>{t('company_signup.consent_privacy')}</Link>.
          </p>
        </CompanyRequestForm>
      )}
    </AccountPage>
  );
}
