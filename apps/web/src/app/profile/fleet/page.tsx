'use client';

import { useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { canStartOwnFleet, rejectionReason } from '@tricigo/utils/fleet/corporateScreen';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { FleetRequest } from '@/components/fleet/FleetRequest';
import { Memberships } from '@/components/fleet/Memberships';
import { OwnedFleet } from '@/components/fleet/OwnedFleet';
import { readOwnerPhone, useFleet } from '@/components/fleet/useFleet';
import { AccountPage } from '@/components/ui/AccountPage';
import { Button } from '@/components/ui/Button';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

/**
 * A fleet of drivers, as in the app (TG-18): to ask for one, to follow the
 * request and its drivers, and to see the fleets one drives for. One page per
 * account: with another one signed in, in this tab or in another, nothing of
 * the one before is left, what was typed included.
 */
export default function FleetPage() {
  const { userId } = useSessionUserId();
  return <AccountFleet key={userId} userId={userId} />;
}

function AccountFleet({ userId }: { userId: string | null }) {
  const { t } = useTranslation('web');
  const fleet = useFleet(userId);
  const ownerPhone = useRead(userId, readOwnerPhone);
  /** Who drives for somebody else asked to set up a fleet of their own. */
  const [ownForm, setOwnForm] = useState(false);
  const [left, setLeft] = useState(false);
  const [sending, setSending] = useState(false);
  // The request has two steps. A read between them finds half a fleet: the form stays until both ended.
  const shown = useRef(fleet.view);
  if (!sending) shown.current = fleet.view;
  const view = shown.current;
  // What leaves the page (a fleet, the form that was sent) takes the focus with it.
  const title = useRef<HTMLHeadingElement>(null);

  const ready = view.kind === 'ready' ? view : null;
  const rejected = ready?.rejectedRequest ?? null;
  const reason = rejected && rejectionReason(rejected.account.suspended_reason);
  const showForm = !!ready && (ready.showRequestForm || (ownForm && !ready.ownerFleet));
  return (
    <AccountPage title={t('fleet.entry_title')} lead={t('fleet.entry_subtitle')} titleRef={title}>
      {left && <div className={styles.pageNotice}><FormMessage tone="success">{t('fleet.left_done')}</FormMessage></div>}
      {view.kind === 'loading' && <WebSkeletonRows count={3} />}
      {view.kind === 'error' && (
        <WebErrorState title={t('fleet.load_error_title')} description={t('fleet.load_error_body')} onRetry={fleet.retry} retrying={fleet.busy} />
      )}
      {ready && fleet.stale && <div className={styles.pageNotice}><FormMessage tone="error">{t('business_shipments.stale')}</FormMessage></div>}

      {ready && ready.memberships.length > 0 && (
        <Memberships
          memberships={ready.memberships}
          onLeft={(memberId) => {
            fleet.left(memberId);
            setLeft(true);
            title.current?.focus();
          }}
        />
      )}
      {canStartOwnFleet(view) && !ownForm && (
        <div className={styles.pageEnd}>
          <Button wide onClick={() => { setLeft(false); setOwnForm(true); }}>{t('fleet.start_own_fleet')}</Button>
        </div>
      )}

      {ready?.ownerFleet && (
        <OwnedFleet owned={ready.ownerFleet} sends={fleet.sends} readAgain={fleet.reloadFleet} changeDrivers={fleet.changeDrivers} />
      )}

      {rejected && (
        <Group title={t('fleet.rejected_title')}>
          <Card padded>
            <p className={styles.textStrong}>{rejected.fleet.name}</p>
            {reason && <p className={styles.text}>{t('fleet.rejected_reason', { reason })}</p>}
            <p className={styles.text}>{t('fleet.rejected_resubmit')}</p>
          </Card>
        </Group>
      )}
      {showForm && userId && (ownerPhone.data === undefined ? <WebSkeletonRows count={2} /> : (
        <div className={rejected || ready.memberships.length > 0 ? styles.pageEnd : undefined}>
          <FleetRequest
            userId={userId}
            ownerPhone={ownerPhone.data}
            onSending={setSending}
            onSent={() => {
              fleet.requested();
              setOwnForm(false);
              title.current?.focus();
            }}
          />
        </div>
      ))}
    </AccountPage>
  );
}
