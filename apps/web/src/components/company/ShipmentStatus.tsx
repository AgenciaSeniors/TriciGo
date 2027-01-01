'use client';

// How the shipment of a business goes (TG-446). The map, the chat and the
// details are in /track, as for any other shipment of this person.

import { useEffect, useRef } from 'react';
import { rideService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatTRC } from '@tricigo/utils';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useSearchingRide } from '@/hooks/useSearchingRide';
import { useRead } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';
import { SHIPMENT_STATES } from './shipmentStates';

const READ_MS = 10_000;

export function ShipmentStatus({ rideId, justBooked, onEnded, onAnother }: {
  rideId: string;
  /** It takes the place of the form that had the focus. */
  justBooked: boolean;
  onEnded: (rideId: string) => void;
  onAnother: () => void;
}) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const read = useRead(rideId, async (id) => {
    const ride = await rideService.getRideById(id);
    if (!ride) throw new Error('shipment not read');
    return ride;
  }, { refresh: true });
  const ride = read.data;
  const state = ride && SHIPMENT_STATES[ride.status];
  const over = state?.over === true;
  const { reload, busy } = read;
  const ends = useRef(onEnded);
  ends.current = onEnded;
  useEffect(() => { if (over) ends.current(rideId); }, [over, rideId]);
  // From its last answer: a slow one is not dropped for the next.
  useEffect(() => {
    if (over || busy) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void reload(); }, READ_MS);
    return () => clearInterval(timer);
  }, [over, busy, reload]);
  useSearchingRide(rideId, ride?.status === 'searching');

  const title = useRef<HTMLHeadingElement>(null);
  const here = !!state;
  useEffect(() => { if (here && justBooked) title.current?.focus(); }, [here, justBooked]);

  if (read.failed) return <WebErrorState title={t('business_shipment.status_error')} description={t('business_shipment.status_error_text')} onRetry={reload} retrying={read.busy} />;
  if (!ride || !state) return <WebSkeletonRows count={3} />;
  const canceled = ride.status === 'canceled';

  return (
    <Card padded>
      <div className={styles.fields}>
        <div className={styles.cardHead}>
          <h2 ref={title} tabIndex={-1} className={styles.companyName}>{t('business_shipment.your_shipment')}</h2>
          <span role="status"><Badge tone={state.tone}>{t(state.textKey)}</Badge></span>
        </div>
        <dl className={styles.route}>
          <div><dt>{t('business_shipment.pickup')}</dt><dd>{shownAddress(ride.pickup_address)}</dd></div>
          <div><dt>{t('business_shipment.destination')}</dt><dd>{shownAddress(ride.dropoff_address)}</dd></div>
          {!canceled && <div><dt>{t('business_shipment.price')}</dt><dd>{formatTRC(ride.final_fare_cup ?? ride.estimated_fare_cup)}</dd></div>}
        </dl>
        {!over && <p className={styles.text}>{t('business_shipment.status_text')}</p>}
        {read.stale && <FormMessage tone="error">{t('business_shipment.status_stale')}</FormMessage>}
        {over ? (
          <>
            <Button look="primary" wide onClick={onAnother}>{t('business_shipment.another')}</Button>
            <ButtonLink wide href={`/rides/${rideId}`}>{t('business_shipment.see_details')}</ButtonLink>
          </>
        ) : <ButtonLink look="primary" wide href={`/track/${rideId}`}>{t('business_shipment.follow')}</ButtonLink>}
      </div>
    </Card>
  );
}
