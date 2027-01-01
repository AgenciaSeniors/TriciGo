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
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useSearchingRide } from '@/hooks/useSearchingRide';
import { useRead } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';

const READ_MS = 10_000;
const ON_THE_WAY = { textKey: 'active_ride_banner.status_on_the_way', tone: 'orange' } as const;
const STATES: Record<string, { textKey: string; tone: BadgeTone; over?: true }> = {
  searching: { textKey: 'active_ride_banner.status_searching', tone: 'amber' },
  accepted: ON_THE_WAY,
  driver_en_route: ON_THE_WAY,
  arrived_at_pickup: { textKey: 'active_ride_banner.status_arrived_delivery', tone: 'orange' },
  in_progress: { textKey: 'active_ride_banner.status_in_progress_delivery', tone: 'orange' },
  arrived_at_destination: { textKey: 'active_ride_banner.status_arriving_delivery', tone: 'orange' },
  completed: { textKey: 'business_shipment.delivered', tone: 'green', over: true },
  canceled: { textKey: 'business_shipment.canceled', tone: 'red', over: true },
  disputed: { textKey: 'business_shipment.disputed', tone: 'amber', over: true },
};

export function ShipmentStatus({ rideId, justBooked, onAnother }: {
  rideId: string;
  /** It takes the place of the form that had the focus. */
  justBooked: boolean;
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
  const state = ride && STATES[ride.status];
  const over = state?.over === true;
  const { reload } = read;
  useEffect(() => {
    if (over) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void reload(); }, READ_MS);
    return () => clearInterval(timer);
  }, [over, reload]);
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
