'use client';

// What one person does in /negocios (TG-446): picks the business, asks for a shipment, sees how it goes, and looks
// through the ones there were. One at a time: that is the rule of the server.

import { useCallback, useEffect, useState } from 'react';
import { businessService, rideService, type BusinessShipmentDetail } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { ButtonLink } from '@/components/ui/Button';
import { Choices } from '@/components/ui/Choice';
import { Fields, SelectField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { NewShipment, type ShipmentDraft } from './NewShipment';
import { repeatedParcel } from './parcelDetails';
import { ShipmentList } from './ShipmentList';
import { forgetRequest, keptRequest } from './shipmentRequest';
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
  const [view, setView] = useState<'new' | 'list'>('new');
  const [kept, setKept] = useState(() => keptRequest(userId));
  const [picked, setPicked] = useState<string | null>(kept?.business.id ?? null);
  const [held, setHeld] = useState(false);
  /** The shipment on the page that was just asked for. */
  const [shown, setShown] = useState<string | null>(null);
  /** The one found in progress: it stays on the page when it ends, so this person reads how. */
  const [followed, setFollowed] = useState<string | null>(null);
  /** The one that is asked for again. Another number is another form. */
  const [draft, setDraft] = useState<{ n: number; businessId: string; from: ShipmentDraft } | null>(null);

  const { reload, change } = desk;
  const stale = useCallback(() => { void reload(); }, [reload]);
  // The one without an answer stays on the page even if this person leaves the business meanwhile.
  const hold = useCallback((now: boolean) => { setHeld(now); setKept((was) => (now ? was ?? keptRequest(userId) : null)); }, [userId]);

  const activeId = desk.data?.activeId ?? null;
  const rideId = shown ?? followed ?? activeId;
  // With one at a time, the shipment in progress is the one that had no answer.
  useEffect(() => {
    setFollowed(rideId);
    const request = rideId && keptRequest(userId);
    if (!request) return;
    forgetRequest(request.key);
    setKept(null);
  }, [rideId, userId]);
  /** They are done with the one on the page. If there is another one on its way, the server says so. */
  const startOver = () => {
    setShown(null);
    setFollowed(null);
    change((now) => ({ ...now, activeId: null }));
    void reload();
  };

  if (desk.failed) return <WebErrorState onRetry={desk.reload} retrying={desk.busy} />;
  if (!desk.data) return <WebSkeletonRows count={3} />;

  const { businesses } = desk.data;
  const status = rideId && <ShipmentStatus key={rideId} rideId={rideId} justBooked={shown !== null} onAnother={startOver} />;
  if (businesses.length === 0 && !kept) {
    // Nobody in the pilot: not a word about it.
    return status || (
      <StateMessage icon="building" title={t('business_shipment.none')} description={t('business_shipment.none_text')}>
        <ButtonLink look="primary" href="/book">{t('business_shipment.book')}</ButtonLink>
      </StateMessage>
    );
  }

  const open = businesses.filter((one) => one.status === 'approved' && one.can_book);
  const only = businesses.length === 1 ? businesses[0] : open.length === 1 ? open[0] : undefined;
  const member = picked ? businesses.find((one) => one.id === picked) : only;
  // They may have left it since: the answer of what they asked for is still theirs.
  const business = member ?? kept?.business;
  const mayAsk = open.some((one) => one.id === business?.id);

  const repeat = (shipment: BusinessShipmentDetail) => {
    setDraft((was) => ({ n: (was?.n ?? 0) + 1, businessId: shipment.business_id, from: { fields: repeatedParcel(shipment), address: shipment.dropoff_address ?? '' } }));
    startOver();
    setView('new');
  };
  const again = draft?.businessId === business?.id ? draft : null;

  return (
    <>
      <div className={styles.pageNotice}>
        <Choices
          label={t('business_shipments.views')}
          hidden
          options={[{ value: 'new', label: t('business_shipments.new') }, { value: 'list', label: t('business_shipments.list') }]}
          value={view}
          onChange={setView}
        />
      </div>
      {businesses.length > 1 && !(view === 'new' && rideId) ? (
        <div className={styles.pageNotice}>
          <Card padded>
            <Fields>
              <SelectField
                id="shipment-business"
                label={t('business_shipment.business')}
                hint={business ? t('business_shipment.business_hint') : undefined}
                value={business?.id ?? ''}
                disabled={held}
                onChange={(e) => { setKept(null); setDraft(null); setPicked(e.target.value || null); }}
              >
                <option value="">{t('business_shipment.select_business')}</option>
                {businesses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </SelectField>
            </Fields>
          </Card>
        </div>
      ) : !(view === 'new' && rideId) && business && (
        <div className={styles.pageNotice}><p className={styles.textStrong}>{business.name}</p></div>
      )}
      {/* What was written, or is on its way, stays while they look through the others. */}
      <div hidden={view !== 'new'}>
        {status || (business && (mayAsk || kept ? (
          <NewShipment key={`${business.id} ${again?.n ?? 0}`} userId={userId} business={business} kept={kept} draft={again?.from ?? null} onHeld={hold} onBooked={setShown} onStale={stale} />
        ) : (
          <StateMessage
            icon="building"
            title={t('business_shipment.cannot')}
            description={t(member?.status === 'approved' ? 'business_shipment.cannot_permission' : 'business_shipment.cannot_stopped')}
          >
            <ButtonLink href="/profile/corporate">{t('business_shipment.see_business')}</ButtonLink>
          </StateMessage>
        )))}
      </div>
      {view === 'list' && member && (
        <ShipmentList key={member.id} userId={userId} business={member} canRepeat={mayAsk && !held} inProgress={activeId !== null} onRepeat={repeat} onStale={stale} />
      )}
    </>
  );
}
