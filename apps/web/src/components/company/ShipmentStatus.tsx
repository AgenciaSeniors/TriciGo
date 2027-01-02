'use client';

// How the shipment of a business goes (TG-446). The map, the chat and the
// details are in /track, as for any other shipment of this person.

import { useEffect, useRef } from 'react';
import { businessDeliveryService, rideService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatTRC } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card } from '@/components/ui/Group';
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useSearchingRide } from '@/hooks/useSearchingRide';
import { useRead, useReadEvery } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';
import { ShipmentParcel, hasNews } from './ShipmentParcel';
import { codeOf } from './shipmentErrors';
import { SHIPMENT_STATES } from './shipmentStates';
import { isOld, readParcel, shipmentBadge } from './shopParcel';

const READ_MS = 10_000;

/** Null: the server said that it is not theirs to see, as for somebody who left the business. */
async function readRide(rideId: string) {
  const ride = await rideService.getRideById(rideId);
  if (ride) return ride;
  // No row is no answer: it is the same without a session. This one refuses it by name.
  try {
    await businessDeliveryService.getShipment(rideId);
  } catch (err) {
    if (codeOf(err) === 'BUSINESS_SHIPMENT_NOT_FOUND') return null;
    throw err;
  }
  throw new Error('shipment not read');
}

export function ShipmentStatus({ rideId, justBooked, managed, onEnded, onOpen, onAnother }: {
  rideId: string;
  /** The businesses this person is an admin of. */
  managed: readonly string[];
  /** It takes the place of the form that had the focus. */
  justBooked: boolean;
  onEnded: (rideId: string) => void;
  onOpen: (rideId: string) => void;
  onAnother: () => void;
}) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const read = useRead(rideId, readRide, { refresh: true });
  const gone = read.data === null;
  const ride = read.data ?? undefined;
  const state = ride && SHIPMENT_STATES[ride.status];
  const pickedUp = ride !== undefined && (ride.status === 'in_progress' || ride.status === 'arrived_at_destination' || ride.status === 'completed' || ride.status === 'disputed');
  const parcel = useRead(pickedUp ? rideId : null, readParcel, { refresh: true });
  const { reload: reloadParcel } = parcel;
  // Of one that ended, whether its parcel is on its way back is known with the parcel.
  const over = gone || (ride !== undefined && state?.over === true && (!pickedUp || parcel.data !== undefined || parcel.failed) && parcel.data?.state !== 'return_authorized' && !isOld(ride.status, parcel.data));
  const { reload } = read;
  const ends = useRef(onEnded);
  ends.current = onEnded;
  useEffect(() => { if (over) ends.current(rideId); }, [over, rideId]);
  useReadEvery(read, over ? null : READ_MS);
  // Not known, or from before: it is asked until it is known, also with the ride over.
  const unread = parcel.failed || parcel.stale;
  useReadEvery(parcel, pickedUp && (!over || unread) ? READ_MS : null);
  useSearchingRide(rideId, ride?.status === 'searching');

  const title = useRef<HTMLHeadingElement>(null);
  const message = useRef<HTMLDivElement>(null);
  const here = !!state;
  useEffect(() => { if (here && justBooked) title.current?.focus(); }, [here, justBooked]);
  useEffect(() => { if (gone && (justBooked || document.activeElement === document.body)) message.current?.focus(); }, [gone, justBooked]);

  if (read.failed) return <WebErrorState title={t('business_shipment.status_error')} description={t('business_shipment.status_error_text')} onRetry={reload} retrying={read.busy} />;
  if (gone) {
    return (
      <div ref={message} tabIndex={-1} className={styles.focusBox}>
        <StateMessage icon="box" title={t('business_shipment.gone')} description={t('business_shipment.gone_text')}>
          <Button look="primary" wide onClick={onAnother}>{t('business_shipment.gone_back')}</Button>
        </StateMessage>
      </div>
    );
  }
  if (!ride || !state) return <WebSkeletonRows count={3} />;
  const canceled = ride.status === 'canceled';
  const badge = shipmentBadge(ride.status, parcel.data);
  const news = hasNews(parcel.data) && !isOld(ride.status, parcel.data) ? parcel.data : null;

  return (
    <>
    <Card padded>
      <div className={styles.fields}>
        <div className={styles.cardHead}>
          <h2 ref={title} tabIndex={-1} className={styles.companyName}>{t('business_shipment.your_shipment')}</h2>
          <span role="status"><Badge tone={badge.tone}>{t(badge.textKey)}</Badge></span>
        </div>
        <dl className={styles.route}>
          <div><dt>{t('business_shipment.pickup')}</dt><dd>{shownAddress(ride.pickup_address)}</dd></div>
          <div><dt>{t('business_shipment.destination')}</dt><dd>{shownAddress(ride.dropoff_address)}</dd></div>
          {!canceled && <div><dt>{t('business_shipment.price')}</dt><dd>{formatTRC(ride.final_fare_cup ?? ride.estimated_fare_cup)}</dd></div>}
        </dl>
        {!over && !pickedUp && <p className={styles.text}>{t('business_shipment.status_text')}</p>}
        {read.stale && <FormMessage tone="error">{t('business_shipment.status_stale')}</FormMessage>}
        {over ? (
          <>
            <Button look="primary" wide onClick={onAnother}>{t('business_shipment.another')}</Button>
            <ButtonLink wide href={`/rides/${rideId}`}>{t('business_shipment.see_details')}</ButtonLink>
          </>
        ) : !state.over && <ButtonLink look={news ? 'secondary' : 'primary'} wide href={`/track/${rideId}`}>{t('business_shipment.follow')}</ButtonLink>}
      </div>
    </Card>
    {pickedUp && unread && <div className={styles.after}><WebErrorState compact title={t(news ? 'business_parcel.stale' : 'business_parcel.failed')} onRetry={reloadParcel} retrying={parcel.busy} /></div>}
    {news && <ShipmentParcel parcel={news} manages={managed.includes(ride.corporate_account_id ?? '')} reload={async () => { void reload(); return reloadParcel(); }} onOpen={onOpen} />}
    </>
  );
}
