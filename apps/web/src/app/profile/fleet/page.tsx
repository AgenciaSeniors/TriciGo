'use client';

import { useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import type { DriverFleet } from '@tricigo/types';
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
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { useSessionUserId } from '@/lib/useSessionUserId';

/**
 * A fleet of drivers, as in the app (TG-18): to ask for one, to follow the
 * request and its drivers, and to see the fleets one drives for. One page per
 * account: with another one signed in, in this tab or in another, nothing of
 * the one before is left, what was typed included.
 *
 * What the person is writing belongs to one thing, and no read moves it to
 * another: a request, to itself, until it is sent whole or discarded; the data
 * of a fleet and a new driver, to the fleet they were opened for.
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
  const [request, setRequest] = useState({ key: 0, started: false });
  const { view } = fleet;
  // What leaves the page (a fleet, the form that was sent) takes the focus with it.
  const title = useRef<HTMLHeadingElement>(null);

  const ready = view.kind === 'ready' ? view : null;
  const rejected = ready?.rejectedRequest ?? null;
  const reason = rejected && rejectionReason(rejected.account.suspended_reason);
  const showForm = !!ready && !fleet.sent && (request.started || ready.showRequestForm || (ownForm && !ready.ownerFleet));
  const ownerFleet = request.started ? null : ready?.ownerFleet;
  const closeRequest = () => {
    setRequest(({ key }) => ({ key: key + 1, started: false }));
    setOwnForm(false);
    title.current?.focus();
  };
  return (
    <AccountPage title={t('fleet.entry_title')} lead={t('fleet.entry_subtitle')} titleRef={title}>
      {left && <div className={styles.pageNotice}><FormMessage tone="success">{t('fleet.left_done')}</FormMessage></div>}
      {view.kind === 'loading' && <WebSkeletonRows count={3} />}
      {view.kind === 'error' && (
        <WebErrorState title={t('fleet.load_error_title')} description={t('fleet.load_error_body')} onRetry={fleet.retry} retrying={fleet.busy} />
      )}
      {ready && fleet.stale && !fleet.sent && <div className={styles.pageNotice}><FormMessage tone="error">{t('business_shipments.stale')}</FormMessage></div>}

      {ready && ready.memberships.length > 0 && (
        <Memberships
          memberships={ready.memberships}
          onLeft={(memberId) => {
            fleet.left(memberId);
            setLeft(true);
            title.current?.focus();
          }}
          onFailed={() => { void fleet.reloadMemberships(); }}
        />
      )}
      {canStartOwnFleet(view) && !ownForm && !request.started && !fleet.sent && (
        <div className={styles.pageEnd}>
          <Button wide onClick={() => { setLeft(false); setOwnForm(true); }}>{t('fleet.start_own_fleet')}</Button>
        </div>
      )}

      {fleet.sent === 'reading' && !ownerFleet && <WebSkeletonRows count={3} />}
      {fleet.sent === 'unread' && !ownerFleet && (
        // It arrived, so it is not an error: what is missing is to see it.
        <div role="status">
          <StateMessage icon="clock" title={t('corporate_request.result_title_pending')} description={t('corporate_request.result_status_unavailable')}>
            <Button busy={fleet.busy} onClick={fleet.retry}>{t('corporate_request.result_refresh')}</Button>
          </StateMessage>
        </div>
      )}
      <ShownFleet fleet={ownerFleet?.fleet ?? null} />
      {ownerFleet && (
        <OwnedFleet key={ownerFleet.fleet.id} owned={ownerFleet} sends={fleet.sends} readAgain={fleet.reloadFleet} changeDrivers={fleet.changeDrivers} />
      )}

      {rejected && !fleet.sent && (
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
            key={request.key}
            userId={userId}
            ownerPhone={ownerPhone.data}
            owned={ready.ownerFleet}
            started={request.started}
            onStart={() => setRequest((now) => (now.started ? now : { ...now, started: true }))}
            onSent={(companyId) => {
              fleet.requested(companyId);
              closeRequest();
            }}
            onFailed={() => { void fleet.reloadFleet(); }}
            onDiscard={closeRequest}
          />
        </div>
      ))}
    </AccountPage>
  );
}

/**
 * An owner with two fleets sees the one that counts most, and a review can
 * change which. Nothing typed for the one before is taken to the other, and
 * it is said: that form was on the page a moment ago.
 */
function ShownFleet({ fleet }: { fleet: DriverFleet | null }) {
  const { t } = useTranslation('web');
  const [seen, setSeen] = useState({ fleet, before: null as DriverFleet | null });
  if (seen.fleet?.id !== fleet?.id) setSeen({ fleet, before: fleet && seen.fleet });
  if (!fleet || !seen.before) return null;
  return <div className={styles.pageNotice}><FormMessage tone="error">{t('fleet_page.switched', { from: seen.before.name, to: fleet.name })}</FormMessage></div>;
}
