'use client';

// What one person does in /negocios (TG-446): picks the business, asks for a
// shipment and sees how it goes. One at a time: that is the rule of the server.

import { useCallback, useEffect, useRef, useState } from 'react';
import { businessService, rideService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Fields, SelectField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { NewShipment } from './NewShipment';
import { keptRequest, parkedRequest, settle } from './shipmentRequest';
import { ShipmentStatus } from './ShipmentStatus';

/** Where the person works, and their shipment in progress. */
async function readDesk(userId: string) {
  const [businesses, rides] = await Promise.all([businessService.getMine(), rideService.getActiveRides(userId)]);
  const active = rides.find((ride) => ride.ride_mode === 'cargo' && businesses.some((one) => one.id === ride.corporate_account_id));
  return { businesses, activeId: active?.id ?? null };
}

export function ShipmentDesk({ userId }: { userId: string }) {
  const { t } = useTranslation('web');
  const desk = useRead(userId, readDesk, { refresh: 'tab' });
  const [kept, setKept] = useState(() => keptRequest(userId));
  const [picked, setPicked] = useState<string | null>(kept?.business.id ?? null);
  /** One of this person from before another account signed in here: only its key is left. */
  const [parked, setParked] = useState(() => parkedRequest(userId));
  const [settling, setSettling] = useState(false);
  const [held, setHeld] = useState(false);
  /** The shipment on the page, and the last one this person is done with. */
  const [shown, setShown] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** The one found in progress: it stays on the page when it ends, so this person reads how. */
  const [followed, setFollowed] = useState<string | null>(null);

  const { reload } = desk;
  const stale = useCallback(() => { void reload(); }, [reload]);
  // The one without an answer stays on the page even if this person leaves the business meanwhile.
  const hold = useCallback((now: boolean) => { setHeld(now); setKept(keptRequest(userId)); }, [userId]);

  const activeId = desk.data?.activeId ?? null;
  const rideId = shown ?? followed ?? (activeId === done ? null : activeId);
  useEffect(() => { setFollowed(rideId); }, [rideId]);
  // The shipment on the page may be the one that had no answer, or another one, of another tab: only the server knows.
  // It is asked again each time the page looks for shipments, until it says.
  const asking = useRef(false);
  const { data } = desk;
  useEffect(() => {
    const request = rideId && keptRequest(userId);
    if (!request || request.closed || asking.current) return;
    asking.current = true;
    settle({ businessId: request.business.id, key: request.key }, true)
      .then(() => setKept(keptRequest(userId)), (err: unknown) => console.error('Could not settle the request:', err))
      .finally(() => { asking.current = false; });
  }, [rideId, userId, data]);
  const settleParked = useCallback(async () => {
    if (!parkedRequest(userId)) return;
    setSettling(true);
    try {
      for (let request = parkedRequest(userId); request; request = parkedRequest(userId)) {
        const settled = await settle(request);
        if (settled.result === 'booked') setShown((now) => now ?? settled.ride_id);
      }
      setParked(null);
    } catch (err) {
      console.error('Could not settle the request:', err);
    } finally {
      setSettling(false);
    }
  }, [userId]);
  useEffect(() => { void settleParked(); }, [settleParked]);

  if (desk.failed) return <WebErrorState onRetry={desk.reload} retrying={desk.busy} />;
  if (!desk.data) return <WebSkeletonRows count={3} />;

  const { businesses } = desk.data;
  if (rideId) return <ShipmentStatus key={rideId} rideId={rideId} justBooked={shown !== null} onAnother={() => { setDone(rideId); setShown(null); setFollowed(null); void reload(); }} />;

  if (parked) {
    return (
      <StateMessage icon="clock" title={t('business_shipment.unanswered')} description={t('business_shipment.parked_text')}>
        <Button look="primary" wide busy={settling} onClick={() => { void settleParked(); }}>{t(settling ? 'business_shipment.checking' : 'business_shipment.check')}</Button>
      </StateMessage>
    );
  }

  const open = businesses.filter((one) => one.status === 'approved' && one.can_book);
  const business = open.find((one) => one.id === (picked ?? (open.length === 1 ? open[0]!.id : null)))
    // They may have left it since: the answer of what they asked for is still theirs.
    ?? kept?.business;

  if (!business && open.length === 0) {
    // Nobody in the pilot: not a word about it.
    return businesses.length === 0 ? (
      <StateMessage icon="building" title={t('business_shipment.none')} description={t('business_shipment.none_text')}>
        <ButtonLink look="primary" href="/book">{t('business_shipment.book')}</ButtonLink>
      </StateMessage>
    ) : (
      <StateMessage
        icon="building"
        title={t('business_shipment.cannot')}
        description={t(businesses.some((one) => one.status === 'approved') ? 'business_shipment.cannot_permission' : 'business_shipment.cannot_stopped')}
      >
        <ButtonLink href="/profile/corporate">{t('business_shipment.see_business')}</ButtonLink>
      </StateMessage>
    );
  }

  return (
    <>
      {open.length > 1 ? (
        <div className={styles.pageNotice}>
          <Card padded>
            <Fields>
              <SelectField
                id="shipment-business"
                label={t('business_shipment.business')}
                hint={business ? t('business_shipment.business_hint') : undefined}
                value={business?.id ?? ''}
                disabled={held}
                onChange={(e) => { setKept(null); setPicked(e.target.value || null); }}
              >
                <option value="">{t('business_shipment.select_business')}</option>
                {open.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </SelectField>
            </Fields>
          </Card>
        </div>
      ) : (
        <p className={`${styles.textStrong} ${styles.pageNotice}`}>{business?.name}</p>
      )}
      {business && (
        <NewShipment key={business.id} userId={userId} business={business} kept={kept} onHeld={hold} onBooked={setShown} onStale={stale} />
      )}
    </>
  );
}
