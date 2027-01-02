'use client';

// What one person does in /negocios (TG-446): picks the business, asks for a shipment, sees how it goes, and looks
// through the ones there were. One at a time: that is the rule of the server.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppError, businessParcelService, businessService, rideService, type BusinessPending, type BusinessShipmentDetail } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Choices } from '@/components/ui/Choice';
import { Fields, SelectField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';
import { StateMessage } from '@/components/ui/StateMessage';
import styles from '@/components/ui/ui.module.css';
import { activeRideChanged } from '@/lib/activeRideSignal';
import { useRead } from '@/lib/useRead';
import { MyInvitations } from './MyInvitations';
import { NewShipment, type ShipmentDraft } from './NewShipment';
import { repeatedParcel } from './parcelDetails';
import { ShipmentDebt } from './ShipmentDebt';
import { ShipmentList } from './ShipmentList';
import { dropClosed, keptRequest, parkedRequest, settle } from './shipmentRequest';
import { ShipmentStatus } from './ShipmentStatus';

/** Where the person works, and their shipment in progress. */
async function readDesk(userId: string) {
  const [businesses, rides] = await Promise.all([businessService.getMine(), rideService.getActiveRides(userId)]);
  const active = rides.find((ride) => ride.ride_mode === 'cargo' && businesses.some((one) => one.id === ride.corporate_account_id));
  return { businesses, activeId: active?.id ?? null };
}

/** What a business has not paid, for its admins. Null: the server has no such thing yet (00873). */
async function readPending(businessId: string): Promise<BusinessPending | null> {
  try {
    return await businessParcelService.getPending(businessId);
  } catch (err) {
    if (err instanceof AppError && err.code === 'BUSINESS_UNAVAILABLE') return null;
    throw err;
  }
}

export function ShipmentDesk({ userId }: { userId: string }) {
  const { t } = useTranslation('web');
  const desk = useRead(userId, readDesk, { refresh: 'tab' });
  const { confirm, dialog } = useConfirmDialog();
  /** Null until it is known what this person can do. */
  const [chosenView, setView] = useState<'new' | 'list' | null>(null);
  const view = chosenView ?? 'new';
  const [kept, setKept] = useState(() => keptRequest(userId));
  const [picked, setPicked] = useState<string | null>(kept?.business.id ?? null);
  /** One of this person that lost its place in this tab: only its key is left. */
  const [parked, setParked] = useState(() => parkedRequest(userId));
  const [settling, setSettling] = useState(false);
  const [held, setHeld] = useState(false);
  /** The shipment on the page that was just asked for. */
  const [shown, setShown] = useState<string | null>(null);
  /** The one found in progress: it stays on the page when it ends, so this person reads how. */
  const [followed, setFollowed] = useState<string | null>(null);
  /** The last one on the page that is known to be over. */
  const [ended, setEnded] = useState<string | null>(null);
  /** Nobody of a business, and one is waiting for their answer. */
  const [invited, setInvited] = useState(false);
  /** Something was written in the form that is open. */
  const written = useRef(false);
  /** The one that is asked for again. Another number is another form. */
  const [draft, setDraft] = useState<{ n: number; businessId: string; from: ShipmentDraft } | null>(null);

  // The one without an answer stays on the page even if this person leaves the business meanwhile.
  const hold = useCallback((now: boolean) => { setHeld(now); setKept(keptRequest(userId)); }, [userId]);

  const businesses = desk.data?.businesses ?? [];
  const open = businesses.filter((one) => one.status === 'approved' && one.can_book);
  const only = businesses.length === 1 ? businesses[0] : open.length === 1 ? open[0] : undefined;
  const member = picked ? businesses.find((one) => one.id === picked) : only;
  const debt = useRead(member?.role === 'admin' ? member.id : null, readPending, { refresh: 'tab' });

  const { reload, change } = desk;
  const { reload: reloadDebt } = debt;
  const stale = useCallback(() => { void reload(); void reloadDebt(); }, [reload, reloadDebt]);

  const activeId = desk.data?.activeId ?? null;
  const rideId = shown ?? followed ?? activeId;
  useEffect(() => {
    setFollowed(rideId);
    if (!rideId) return;
    // The form is gone, with what was written in it.
    written.current = false;
    setDraft(null);
  }, [rideId]);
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
  const over = (id: string) => {
    if (id !== rideId) return;
    setEnded(id);
    activeRideChanged();
  };
  // Who may not ask for shipments comes to look at them.
  useEffect(() => {
    if (!desk.data) return;
    const first = desk.data.activeId || keptRequest(userId) || parkedRequest(userId) || desk.data.businesses.some((one) => one.status === 'approved' && one.can_book) ? 'new' : 'list';
    setView((now) => now ?? first);
  }, [desk.data, userId]);
  // The business they picked is not theirs any more: what was for it goes with it, and the page opens on what they have left.
  // A request without an answer is still waiting for the one of that business, so it stays until there is one.
  const pickedIsGone = !!desk.data && !!picked && !kept && !desk.data.businesses.some((one) => one.id === picked);
  useEffect(() => {
    if (!pickedIsGone) return;
    written.current = false;
    setDraft(null);
    setPicked(null);
  }, [pickedIsGone]);
  /** They are done with the one on the page. If there is another one on its way, the server says so. */
  const startOver = () => {
    setShown(null);
    setFollowed(null);
    change((now) => ({ ...now, activeId: null }));
    void reload();
  };

  if (desk.failed) return <WebErrorState onRetry={desk.reload} retrying={desk.busy} />;
  if (!desk.data) return <WebSkeletonRows count={3} />;

  const managed = businesses.filter((one) => one.role === 'admin').map((one) => one.id);
  const status = rideId && <ShipmentStatus key={rideId} rideId={rideId} justBooked={shown !== null} managed={managed} onEnded={over} onOpen={setShown} onAnother={startOver} />;
  if (businesses.length === 0 && !kept && !parked) {
    // Nobody in the pilot: not a word about it. Who was invited to a business of it answers here too.
    return status || (
      <>
        <MyInvitations userId={userId} onJoined={stale} onOpen={setInvited} />
        {!invited && (
          <StateMessage icon="building" title={t('business_shipment.none')} description={t('business_shipment.none_text')}>
            <ButtonLink look="primary" href="/book">{t('business_shipment.book')}</ButtonLink>
          </StateMessage>
        )}
      </>
    );
  }

  // They may have left it since: the answer of what they asked for is still theirs.
  const business = member ?? kept?.business;
  const mayAsk = open.some((one) => one.id === business?.id);

  // Nobody knows yet whether there is one: until then there is no other.
  const pending = held || !!parked || (!!kept && !kept.closed);
  const repeat = async (shipment: BusinessShipmentDetail) => {
    if ((written.current || kept?.closed) && !await confirm({ title: t('business_shipments.replace_ask'), message: t('business_shipments.replace_text'), confirmLabel: t('business_shipments.replace') })) return;
    written.current = false;
    dropClosed();
    setKept(null);
    const { dropoff_address: address, dropoff_lat: lat, dropoff_lng: lng } = shipment;
    const point = address && lat !== null && lng !== null ? { address, lat, lng } : null;
    setDraft((was) => ({ n: (was?.n ?? 0) + 1, businessId: shipment.business_id, from: { fields: repeatedParcel(shipment), address: address ?? '', point } }));
    startOver();
    setView('new');
  };
  // At the limit nobody asks for shipments until all of it is paid. One without an answer is still asked about.
  const blocked = debt.data?.blocked === true && !rideId && !pending;
  const again = draft?.businessId === business?.id ? draft : null;

  return (
    <>
      {dialog}
      <div className={styles.pageNotice}>
        <Choices
          label={t('business_shipments.views')}
          hidden
          options={[{ value: 'new', label: t('business_shipments.new') }, { value: 'list', label: t('business_shipments.list') }]}
          value={view}
          onChange={(next) => { setView(next); void reloadDebt(); }}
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
                disabled={pending}
                onChange={(e) => { written.current = false; dropClosed(); setKept(null); setDraft(null); setPicked(e.target.value || null); }}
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
      {debt.failed && <div className={styles.pageNotice}><WebErrorState compact title={t('business_debt.failed')} onRetry={debt.reload} retrying={debt.busy} /></div>}
      {member && debt.data && (
        <div className={styles.pageNotice}><ShipmentDebt key={member.id} shown={view === 'list' || blocked} businessId={member.id} pending={debt.data} reload={reloadDebt} onPaid={(now) => debt.change(() => now)} /></div>
      )}
      {/* What was written, or is on its way, stays while they look through the others. */}
      <div hidden={view !== 'new' || blocked}>
        {status || (parked ? (
          <StateMessage icon="clock" title={t('business_shipment.unanswered')} description={t('business_shipment.parked_text')}>
            <Button look="primary" wide busy={settling} onClick={() => { void settleParked(); }}>{t(settling ? 'business_shipment.checking' : 'business_shipment.check')}</Button>
          </StateMessage>
        ) : business && (mayAsk || kept ? (
          <NewShipment key={`${business.id} ${again?.n ?? 0}`} userId={userId} business={business} kept={kept} draft={again?.from ?? null} onHeld={hold} onWritten={() => { written.current = true; }} onBooked={setShown} onStale={stale} />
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
        <ShipmentList key={member.id} userId={userId} business={member} canRepeat={mayAsk && !pending} inProgress={rideId !== null && ended !== rideId} onEnded={over} onRepeat={(shipment) => { void repeat(shipment); }} onStale={stale} />
      )}
    </>
  );
}
