'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { businessService, corporateService, paymentService, type CorporateRequestOutcome, type MyBusiness } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { CorporateAccount } from '@tricigo/types';
import { formatPhoneForDisplay } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { RechargePending } from '@/components/RechargePending';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { BusinessMember } from '@/components/company/BusinessMember';
import { CompanyAccount, type CompanyWithRole } from '@/components/company/CompanyAccount';
import { draftSession } from '@/components/company/CompanyRequestForm';
import { MyInvitations } from '@/components/company/MyInvitations';
import { RequestResult } from '@/components/company/RequestResult';
import { useCompanyRecharge } from '@/components/company/useCompanyRecharge';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card } from '@/components/ui/Group';
import { CardMessage, StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useReadAgain } from '@/hooks/useReadAgain';
import { useRechargeResult } from '@/hooks/useRechargeResult';
import { corporateRequests } from '@/lib/corporateRequests';
import { redirectToLogin } from '@/lib/loginReturn';
import { useSessionUserId } from '@/lib/useSessionUserId';
import CorporateRequestForm from './CorporateRequestForm';

const NO_ACCOUNTS: CompanyWithRole[] = [];
const NO_BUSINESSES: MyBusiness[] = [];
type RequestBranch = 'loading' | 'failed' | 'list' | 'confirmed' | 'approved' | 'pending' | 'rejected' | 'suspended' | 'form' | 'hidden';

/** The companies of a person, each with their role in it. */
async function readCompanies(userId: string): Promise<CompanyWithRole[]> {
  const companies = await corporateService.getMyAccounts(userId);
  return Promise.all(companies.map(async (company) => {
    const role = await corporateService.getEmployeeRole(company.id, userId);
    // They are in the list because of that same row: no role is a read that
    // failed, and showing it as "employee" took the page away from its admin.
    if (!role) throw new Error('company role not read');
    return { ...company, role };
  }));
}

/** Why it was rejected: plain text. Until 00796 the details of the request shared the column as JSON, which nobody reads. */
function rejectionReason(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as { reason?: string } | null)?.reason ?? null;
  } catch {
    return raw;
  }
}

export default function CorporatePage() {
  const router = useRouter();
  const { t } = useTranslation('web');
  // The account signed in now, followed when the session changes (TG-273).
  // The page itself stays on the first account it loaded (a draft typed for it
  // is refused after a session change, never sent); a request result is shown
  // and confirmed only while its owner is the live session.
  const { userId: sessionUserId, loading: sessionLoading } = useSessionUserId();
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => {
    if (!userId && sessionUserId) setUserId(sessionUserId);
  }, [userId, sessionUserId]);
  const authLoading = sessionLoading || (!userId && !!sessionUserId);
  // Everything the page read was read for userId. It is shown only while that
  // account is the live session: after a sign out or another account signs
  // in, the previous account's companies, request and confirmation are never
  // shown, and they come back if it signs in again (TG-273 B1).
  const pageLive = !!userId && userId === sessionUserId;
  // What the page showed while its account was live. After the session
  // changes only a request form stays mounted, without its fields: it keeps
  // what its owner typed for when they sign in again (the service refuses to
  // send it meanwhile). Everything read for the account is hidden.
  const lastLiveBranch = useRef<RequestBranch>('loading');
  // Each read keeps the account it was read for, so a late answer of a
  // previous account is never shown as the current one's.
  const [accountsRead, setAccountsRead] = useState<{ ownerId: string; list: CompanyWithRole[]; businesses: MyBusiness[] } | null>(null);
  const accounts = pageLive && accountsRead?.ownerId === sessionUserId ? accountsRead.list : NO_ACCOUNTS;
  const setAccounts = useCallback((update: (prev: CompanyWithRole[]) => CompanyWithRole[]) => {
    setAccountsRead((prev) => (prev ? { ...prev, list: update(prev.list) } : prev));
  }, []);
  const [loading, setLoading] = useState(true);
  const [accountsFailed, setAccountsFailed] = useState(false);
  /** There is an invitation of a business to answer (TG-444). */
  const [invited, setInvited] = useState(false);

  // Onboarding (non-members): most recent request (pending/rejected/none).
  const [requestRead, setRequestRead] = useState<{ ownerId: string; row: CorporateAccount | null; failed: boolean } | null>(null);
  const requestOwn = pageLive && requestRead?.ownerId === sessionUserId ? requestRead : null;
  const requestStatus = requestOwn?.row ?? null;
  const requestReadFailed = requestOwn?.failed ?? false;
  const [requestLoading, setRequestLoading] = useState(true);
  const [requestVersion, setRequestVersion] = useState(0);
  // A request the form sent or recovered (TG-273). Shown here until the status
  // read shows that same account, and its stored pointer is dropped only then:
  // a failed status read never turns it back into an empty form.
  const [confirmed, setConfirmed] = useState<CorporateRequestOutcome | null>(null);
  const onRequestSubmitted = useCallback((outcome: CorporateRequestOutcome) => {
    setConfirmed(outcome);
    setRequestVersion((v) => v + 1);
  }, []);

  /** How many times rules were saved here: a list asked before one of them has the old limits, and the next save would send them back. */
  const savedRules = useRef(0);
  const loadAccounts = useCallback(async (uid: string) => {
    try {
      let asked: number;
      let list: CompanyWithRole[];
      let mine: MyBusiness[] | { failed: unknown };
      do {
        asked = savedRules.current;
        [list, mine] = await Promise.all([readCompanies(uid), businessService.getMine().catch((err: unknown) => ({ failed: err }))]);
      } while (asked !== savedRules.current);
      // The company they read stays on the page without the other list. With neither, nobody knows what they have.
      if ('failed' in mine) {
        if (list.length === 0) throw mine.failed;
        console.error('Businesses not read:', mine.failed);
      }
      setAccountsRead({ ownerId: uid, list, businesses: 'failed' in mine ? NO_BUSINESSES : mine });
      setAccountsFailed(false);
    } catch (err) {
      console.error('Companies not read:', err);
      setAccountsFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    loadAccounts(userId);
  }, [userId, loadAccounts]);

  // Most recent corporate request — drives the empty-state UI (form / "in
  // review" / "rejected — resubmit"), parity con el client.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setRequestLoading(true);
    corporateService.readRequestStatus(userId)
      .then((data) => { if (!cancelled) setRequestRead({ ownerId: userId, row: data, failed: false }); })
      .catch(() => { if (!cancelled) setRequestRead({ ownerId: userId, row: null, failed: true }); })
      .finally(() => { if (!cancelled) setRequestLoading(false); });
    return () => { cancelled = true; };
  }, [userId, requestVersion]);

  // Where they work without reading the account: an employee of a pilot business, or anybody while it
  // is on hold (TG-444). Who has nothing else than the one they requested reads the page of that request.
  const unlisted = (pageLive && accountsRead?.ownerId === sessionUserId ? accountsRead.businesses : NO_BUSINESSES)
    .filter((one) => !accounts.some((account) => account.id === one.id));
  const onlyTheirRequest = accounts.length === 0 && unlisted.every((one) => one.role === 'admin' && (requestLoading || one.id === requestStatus?.id));
  const works = onlyTheirRequest ? NO_BUSINESSES : unlisted;
  const nothing = accounts.length === 0 && works.length === 0;

  // TG-273. The confirmation is the signed-in account's only: a previous
  // account's confirmation is never shown to, or confirmed by, the next one.
  const ownConfirmed = pageLive && confirmed && confirmed.ownerId === sessionUserId ? confirmed : null;
  // The server's current version of that request, when the status read has it.
  const confirmedStatus = ownConfirmed && requestStatus?.id === ownConfirmed.accountId ? requestStatus : null;
  // An approved request shows as its account in the list. Until the list has
  // it, the confirmation stays (with the approved status) and the pointer
  // stays: an approved request is never offered as a new empty form.
  const confirmedInList = !!ownConfirmed && accounts.some((a) => a.id === ownConfirmed.accountId);
  const confirmedPresented = !!ownConfirmed
    && (confirmedInList || (!!confirmedStatus && confirmedStatus.status !== 'approved'));
  useEffect(() => {
    if (sessionUserId && ownConfirmed && confirmedPresented) {
      void corporateRequests.confirm(sessionUserId, ownConfirmed);
    }
  }, [sessionUserId, ownConfirmed, confirmedPresented]);
  // Approved but not in the list yet: read the list again.
  const approvedNotListed = requestStatus?.status === 'approved' && !accounts.some((a) => a.id === requestStatus.id);
  useEffect(() => {
    if (userId && approvedNotListed) void loadAccounts(userId);
  }, [userId, approvedNotListed, requestStatus, loadAccounts]);
  const refreshRequest = () => {
    setRequestVersion((v) => v + 1);
    if (userId) void loadAccounts(userId);
  };

  // Back from the provider with ?intent=<id>: the same result, and the same wait
  // after a decline, as the other recharge pages (TG-133). The address keeps the
  // payment when another account signs in here: nothing is said of it until the
  // server says that it is of this account, and one of another is as if it were
  // not there. While that is not known, or cannot be read, the page only says
  // that it is checking: no result, no reference, and no other payment.
  const searchParams = useSearchParams();
  const intentInAddress = searchParams?.get('intent') || '';
  const [notOurs, setNotOurs] = useState('');
  const returnIntentId = pageLive && intentInAddress !== notOurs ? intentInAddress : '';
  const recharge = useRechargeResult(returnIntentId, userId ?? undefined);
  useEffect(() => {
    // Once it is out, `foreign` still speaks of it for one render: it must not come back.
    if (recharge.foreign && returnIntentId) setNotOurs(returnIntentId);
  }, [recharge.foreign, returnIntentId]);
  const returnResult = recharge.result;
  const isOurs = !!returnIntentId && recharge.owned === 'yes';
  const [askingOwner, setAskingOwner] = useState(false);
  const askOwner = async () => {
    setAskingOwner(true);
    await recharge.askOwner();
    setAskingOwner(false);
  };
  // A credited recharge makes every balance on the page old: they are read again
  // at once. The payment says which company it was for, and its card says so; if
  // that cannot be read, the page does.
  const credited = isOurs && returnResult === 'credited';
  const [recharged, setRecharged] = useState<{ accountId: string | null } | null>(null);
  useEffect(() => {
    if (!credited) return;
    let cancelled = false;
    paymentService.getPaymentIntent(returnIntentId)
      .then((intent) => intent?.corporate_account_id ?? null, () => null)
      .then((accountId) => { if (!cancelled) setRecharged({ accountId }); });
    return () => { cancelled = true; };
  }, [returnIntentId, credited]);
  const creditedSomewhere = credited && recharged !== null && !accounts.some((account) => account.id === recharged.accountId);
  const notCharged = isOurs && (returnResult === 'canceled' || returnResult === 'declined' || returnResult === 'closed' || returnResult === 'refunded');

  // One payment at a time, whichever company it is for.
  const companyRecharge = useCompanyRecharge(pageLive ? userId : null);

  // One of the two reads failed, and nothing else says what this person has.
  const unread = pageLive && nothing && !ownConfirmed && !loading && !requestLoading && (accountsFailed || requestReadFailed);
  const readAll = () => {
    if (!userId) return;
    setLoading(true);
    setRequestVersion((v) => v + 1);
    void loadAccounts(userId);
  };
  useReadAgain(readAll, unread);

  if (!authLoading && !userId) {
    redirectToLogin(router);
    return null;
  }

  const liveBranch: RequestBranch = loading
    ? 'loading'
    : !nothing
      ? 'list'
      : requestLoading
        ? 'loading'
        : unread
          ? 'failed'
          : ownConfirmed && !confirmedPresented
            ? 'confirmed'
            : requestStatus?.status === 'approved'
              ? 'approved'
              : requestStatus?.status === 'pending'
                ? 'pending'
                : requestStatus?.status === 'rejected'
                  ? 'rejected'
                  // Their company stopped: an empty request form said nothing about it.
                  : requestStatus?.status === 'suspended'
                    ? 'suspended'
                    : 'form';
  if (pageLive) lastLiveBranch.current = liveBranch;
  const kept = lastLiveBranch.current;
  const branch: RequestBranch = pageLive ? liveBranch : kept === 'form' || kept === 'rejected' ? kept : 'hidden';

  const reason = branch === 'rejected' && requestStatus ? rejectionReason(requestStatus.suspended_reason) : null;
  return (
    <AccountPage title={t('corporate_title')} lead={pageLive && branch === 'form' && !invited && t('corporate_form.intro')}>
      {returnIntentId && !isOurs && (
        <div className={styles.pageNotice}>
          {recharge.owned === 'unread'
            ? <WebErrorState compact title={t('account.company_payment_unread')} onRetry={() => { void askOwner(); }} retrying={askingOwner} />
            : <div role="status"><CardMessage>{t('account.company_payment_asking')}</CardMessage></div>}
        </div>
      )}
      {/* No new link while the last payment can still be charged (TG-133). */}
      {isOurs && (recharge.pending || recharge.unprocessed) && (
        <div role="status" className={styles.pageNotice}>
          <Card padded>
            <p className={styles.text}>{t(recharge.unprocessed ? 'recharge_check.not_started' : `recharge.${returnResult}`)}</p>
            {recharge.pending && <RechargePending intentId={returnIntentId} recharge={recharge} />}
          </Card>
        </div>
      )}
      {notCharged && <div className={styles.pageNotice}><FormMessage tone="error">{t(`recharge.${returnResult}`)}</FormMessage></div>}

      {creditedSomewhere && <div className={styles.pageNotice}><FormMessage tone="success">{t('corporate_recharge_success')}</FormMessage></div>}

      {/* A form says it itself: what it holds is not lost. */}
      {!pageLive && !authLoading && branch === 'hidden' && (
        <div role="status" className={styles.pageNotice}>
          <Card padded><p className={styles.text}>{t('corporate_request.page_session_changed')}</p></Card>
        </div>
      )}

      {pageLive && userId && <MyInvitations key={userId} userId={userId} onJoined={() => { void loadAccounts(userId); }} onOpen={setInvited} />}
      {/* Above the invitation it read as if saying yes needed a company of one's own. */}
      {pageLive && branch === 'form' && invited && <div className={styles.pageNotice}><p className={styles.text}>{t('corporate_form.intro')}</p></div>}

      {branch === 'hidden' ? null : authLoading || branch === 'loading' || !userId ? (
        <WebSkeletonRows count={4} />
      ) : branch === 'failed' ? (
        <WebErrorState title={t('account.company_load_error')} onRetry={readAll} />
      ) : branch === 'confirmed' && ownConfirmed ? (
        <RequestResult
          outcome={confirmedStatus ? { ...ownConfirmed, status: confirmedStatus.status, name: confirmedStatus.name ?? ownConfirmed.name } : ownConfirmed}
          statusUnavailable={requestReadFailed || !confirmedStatus}
          action={<Button onClick={refreshRequest}>{t('corporate_request.result_refresh')}</Button>}
        />
      ) : branch === 'approved' && requestOwn && requestStatus ? (
        /* Approved, the account is not in the list yet: never a new form. */
        <RequestResult
          outcome={{ ownerId: requestOwn.ownerId, requestId: '', accountId: requestStatus.id, status: 'approved', name: requestStatus.name ?? null, kind: 'accepted' }}
          action={<Button onClick={refreshRequest}>{t('corporate_request.result_refresh')}</Button>}
        />
      ) : branch === 'pending' && requestStatus ? (
        <StateMessage
          icon="clock"
          title={t('corporate_request_pending_title')}
          description={<>{t('corporate_request_pending_desc')} <strong>{requestStatus.name}</strong>. {t('corporate_request_pending_eta')}</>}
        >
          <p className={styles.text}>
            {t('corporate_request_contact')}: {[formatPhoneForDisplay(requestStatus.contact_phone), requestStatus.contact_email].filter(Boolean).join(' · ')}
          </p>
        </StateMessage>
      ) : branch === 'suspended' && requestStatus ? (
        <StateMessage
          tone="error"
          icon="warning"
          title={t('account.company_suspended')}
          description={<><strong>{requestStatus.name}</strong>. {t('account.company_suspended_desc')}</>}
        >
          <ButtonLink look="primary" href="/support">{t('support.title')}</ButtonLink>
        </StateMessage>
      ) : branch === 'rejected' ? (
        <>
          {requestStatus && (
            <StateMessage
              tone="error"
              icon="warning"
              title={t('corporate_request_rejected_title')}
              description={<>{reason && <>{t('corporate_request_reason')}: {reason}. </>}{t('corporate_request_resubmit')}</>}
            />
          )}
          <CorporateRequestForm userId={userId} session={draftSession(userId, sessionUserId)} onSubmitted={onRequestSubmitted} shownAccountId={requestRead?.row?.id ?? null} />
        </>
      ) : branch === 'list' ? (
        <>
          {/* Only a business of the pilot is in this list. Who may not ask for shipments looks through them (TG-446). */}
          {pageLive && accountsRead?.ownerId === userId && accountsRead.businesses.length > 0 && (
            <div className={styles.pageNotice}>
              {accountsRead.businesses.some((one) => one.status === 'approved' && one.can_book)
                ? <ButtonLink look="primary" wide href="/negocios">{t('business_shipment.open')}</ButtonLink>
                : <ButtonLink wide href="/negocios">{t('business_shipments.open')}</ButtonLink>}
            </div>
          )}
          {accounts.map((account) => (
            <div key={account.id} className={styles.company}>
              <CompanyAccount
                account={account}
                userId={userId}
                credited={credited}
                recharged={credited && recharged?.accountId === account.id}
                canPay={!recharge.pending}
                recharge={companyRecharge}
                onPolicies={(policies) => {
                  savedRules.current += 1;
                  setAccounts((list) => list.map((a) => (a.id === account.id ? { ...a, ...policies } : a)));
                }}
              />
            </div>
          ))}
          {works.map((business) => <div key={business.id} className={styles.company}><BusinessMember business={business} /></div>)}
        </>
      ) : (
        <CorporateRequestForm userId={userId} session={draftSession(userId, sessionUserId)} onSubmitted={onRequestSubmitted} />
      )}
    </AccountPage>
  );
}
