'use client';

// One shipment of a business, whole, and what this person can do with it (TG-446, S12). What they see and may do is
// the server's answer (00872): a button that is not for them is not here, and the server refuses it anyway.

import { useEffect, useId, useRef, useState } from 'react';
import { businessDeliveryService, businessService, rideService, type BusinessLinkAction, type BusinessShipmentDetail } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { cancellationReasonText, formatPhoneForDisplay, formatTRC, PACKAGE_CATEGORY_LABELS } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { reasonLang } from '@/components/DeliveryVehiclePicker';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { WebSkeletonRows } from '@/components/WebSkeleton';
import { Badge } from '@/components/ui/Badge';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Fields, SelectField } from '@/components/ui/Field';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { useRead } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';
import { codeOf, shipmentErrorKey } from './shipmentErrors';
import { shipmentReference } from './shipmentsCsv';
import { ShipmentParcel, hasNews } from './ShipmentParcel';
import { isOld, readParcel, shipmentBadge } from './shopParcel';

const READ_MS = 15_000;
/** From here on there can be something to say of the parcel (00873). */
const PICKED_UP = ['in_progress', 'arrived_at_destination', 'completed', 'disputed'];
/** A slow answer about the stars must not keep somebody from canceling. */
const STARS_WAIT_MS = 5_000;
const WITH_TIME: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' };

type Said = { tone: 'error' | 'success'; text: string };
/** What a button does here. */
type Act = 'cancel' | 'hand_over' | BusinessLinkAction;

/** What canceling does to the stars of who asked for it. Null: nobody knows in time. */
const losesStars = (rideId: string): Promise<boolean | null> => Promise.race([
  rideService.previewCancellationImpact(rideId).then((impact) => impact && impact.rating_penalized === true, () => null),
  new Promise<null>((late) => { setTimeout(late, STARS_WAIT_MS, null); }),
]);

export function ShipmentDetail({ rideId, userId, businessId, manages, repeat, onEnded, onRepeat, onOpen, onBack }: {
  rideId: string;
  userId: string;
  businessId: string;
  /** An admin of the business. */
  manages: boolean;
  /** 'later': they have another one on its way. */
  repeat: 'yes' | 'no' | 'later';
  onEnded: (rideId: string) => void;
  onRepeat: (shipment: BusinessShipmentDetail) => void;
  /** Another one: the return of this, or the one this brings back. */
  onOpen: (rideId: string) => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const id = useId();
  const { confirm, dialog } = useConfirmDialog();
  const back = useRef(onBack);
  back.current = onBack;
  const read = useRead(rideId, async (ride) => {
    try {
      return await businessDeliveryService.getShipment(ride);
    } catch (err) {
      // It is not theirs to read any more: what was on the page goes too.
      if (codeOf(err) === 'BUSINESS_SHIPMENT_NOT_FOUND') back.current();
      throw err;
    }
  }, { refresh: true });
  const shipment = read.data;
  const active = shipment?.state === 'active';
  const parcel = useRead(shipment && PICKED_UP.includes(shipment.status) ? rideId : null, readParcel, { refresh: true });
  const { reload: reloadParcel } = parcel;
  /** Its ride is over and the parcel is still on its way back to the shop, or what is known of it is from before. */
  const comingBack = parcel.data?.state === 'return_authorized' || (shipment !== undefined && isOld(shipment.status, parcel.data));
  const known = !shipment || !PICKED_UP.includes(shipment.status) || parcel.data !== undefined || parcel.failed;
  const ended = shipment !== undefined && !active && known && !comingBack;
  const ends = useRef(onEnded);
  ends.current = onEnded;
  useEffect(() => { if (ended) ends.current(rideId); }, [ended, rideId]);
  const { reload, busy: reading } = read;
  // From its last answer: a slow one is not dropped for the next.
  useEffect(() => {
    if (!(active || comingBack) || reading) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') { void reload(); void reloadParcel(); } }, READ_MS);
    return () => clearInterval(timer);
  }, [active, comingBack, reading, reload, reloadParcel]);

  const title = useRef<HTMLHeadingElement>(null);
  const here = shipment !== undefined;
  useEffect(() => { if (here) title.current?.focus(); }, [here]);

  const people = useRead(shipment?.can_hand_over ? businessId : null, businessService.getPeople);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState<Act | null>(null);
  const [said, setSaid] = useState<(Said & { failed?: Act }) | null>(null);
  // The button that had the focus left with what it did.
  useEffect(() => { if (said && !busy && document.activeElement === document.body) title.current?.focus(); }, [said, busy, shipment]);
  const once = useOneAtATime();

  /** Does one thing, says what came of it, and reads the shipment as it is now. */
  const act = (name: Act, action: () => Promise<Said>) => once(async () => {
    setSaid(null);
    setBusy(name);
    try {
      setSaid(await action());
    } catch (err) {
      console.error(`The shipment: ${name} failed:`, err);
      setSaid({ tone: 'error', text: t(shipmentErrorKey(err)), failed: name });
    }
    await reload();
    setBusy(null);
  });

  if (read.failed) {
    return (
      <>
        <WebErrorState title={t('business_shipments.one_failed')} onRetry={reload} retrying={read.busy} />
        <div className={styles.after}><Button wide onClick={onBack}>{t('business_shipments.back')}</Button></div>
      </>
    );
  }
  if (!shipment) return <WebSkeletonRows count={4} />;

  const state = shipmentBadge(shipment.status, parcel.data);
  // Only the return of a parcel has no place where it was picked up. Its fare here is what was reserved, and not its price.
  const isReturn = shipment.pickup_id === null;
  const day = (iso: string | null) => (iso ? formatProfileDate(iso, i18n.language, WITH_TIME) : '');
  const { driver } = shipment;
  const size = [shipment.length_cm, shipment.width_cm, shipment.height_cm];
  const category = shipment.category && (PACKAGE_CATEGORY_LABELS as Record<string, Record<string, string>>)[shipment.category]?.[reasonLang(i18n.language)];
  const noName = t('business_shipments.no_name');
  // Its answer was lost and the shipment says that it was done.
  const done = said?.failed === 'cancel' && shipment.state === 'canceled' ? t('business_shipments.canceled_now')
    : said?.failed === 'revoke' && active && !shipment.share_token ? t('business_shipments.link_revoked')
      : said?.failed === 'renew' && shipment.share_token ? t('business_shipments.link_renewed') : null;
  const told: Said | null = done ? { tone: 'success', text: done } : said;

  const cancel = async () => {
    const { status } = shipment;
    const mine = shipment.requested_by === userId;
    let stars: boolean | null = false;
    if (mine && status !== 'searching') {
      setBusy('cancel');
      stars = await losesStars(rideId);
      setBusy(null);
    }
    const message = [
      t(status === 'searching' ? 'business_shipments.cancel_searching' : 'business_shipments.cancel_driver'),
      stars === null ? t('business_shipments.cancel_stars_unknown') : stars && t('business_shipments.cancel_stars'),
    ].filter(Boolean).join('\n\n');
    if (!await confirm({ title: t('business_shipments.cancel_ask'), message, confirmLabel: t('business_shipments.cancel_yes'), cancelLabel: t('business_shipments.cancel_no'), destructive: true })) return;
    await act('cancel', async () => {
      // The state the question was about: if it is another one by now, the server cancels nothing.
      await businessDeliveryService.cancelShipment(rideId, status);
      return { tone: 'success', text: t('business_shipments.canceled_now') };
    });
  };

  const link = async (action: BusinessLinkAction) => {
    if (action === 'revoke' && !await confirm({ title: t('business_shipments.revoke_ask'), message: t('business_shipments.revoke_text'), confirmLabel: t('business_shipments.revoke'), destructive: true })) return;
    await act(action, async () => {
      const { result } = await businessDeliveryService.manageLink(rideId, action);
      return { tone: result === 'revoked' || result === 'renewed' || result === 'sent' ? 'success' : 'error', text: t(`business_shipments.link_${result}`) };
    });
  };

  const handOver = () => act('hand_over', async () => {
    try {
      await businessDeliveryService.handOverShipment(rideId, next);
    } catch (err) {
      // About the person who was chosen, not about who chose.
      if (codeOf(err) !== 'BUSINESS_BOOKING_NOT_ALLOWED') throw err;
      setNext('');
      void people.reload();
      return { tone: 'error', text: t('business_shipments.cannot_follow') };
    }
    setNext('');
    return { tone: 'success', text: t('business_shipments.handed_over') };
  });

  const rows: [string, string | null | false | undefined][] = [
    [t('business_shipments.requested_at'), day(shipment.requested_at)],
    [t('business_shipments.requested_by'), shipment.requested_by_name || noName],
    [t('business_shipments.followed_by'), shipment.requester_left && (shipment.followed_by_name || noName)],
    [t('business_shipments.branch'), [shipment.pickup_name, shownAddress(shipment.pickup_address ?? '')].filter(Boolean).join('\n')],
    [t('business_shipments.destination'), [shownAddress(shipment.dropoff_address ?? ''), shipment.dropoff_notes].filter(Boolean).join('\n')],
    [t('business_shipments.recipient'), [shipment.recipient_name || noName, shipment.recipient_phone && formatPhoneForDisplay(shipment.recipient_phone)].filter(Boolean).join('\n')],
    // Nobody hands it over with the code while support keeps it.
    [t('business_shipments.code'), parcel.data?.state !== 'held' && !isReturn && shipment.delivery_code],
    [t('business_shipment.parcel'), [category, shipment.description].filter(Boolean).join('\n')],
    [t('business_shipment.instructions_short'), shipment.instructions],
    [t('business_shipment.weight'), shipment.weight_kg !== null && String(shipment.weight_kg)],
    [t('business_shipment.size_short'), size.some((cm) => cm !== null) && size.map((cm) => cm ?? '–').join(' × ')],
    [t('business_shipments.driver'), driver && [driver.name, [driver.vehicle_make, driver.vehicle_model, driver.vehicle_color, driver.vehicle_plate].filter(Boolean).join(' · ')].filter(Boolean).join('\n')],
    [t('business_shipments.price'), shipment.state !== 'canceled' && !isReturn && formatTRC(shipment.fare_cup)],
    // Only an admin gets these two.
    [t('business_shipments.extra'), !!shipment.extra_cup && formatTRC(shipment.extra_cup)],
    [t('business_shipments.charged'), shipment.charged_cup !== null && shipment.state !== 'canceled' && formatTRC(shipment.charged_cup)],
    [t('business_shipments.ended_at'), day(shipment.completed_at ?? shipment.canceled_at)],
    [t('business_shipments.reason'), shipment.state === 'canceled' && cancellationReasonText(shipment.cancellation_reason, t)],
  ];

  // There is half an hour to decide: it goes before the details, and the title stays where it was.
  const news = hasNews(parcel.data) && !isOld(shipment.status, parcel.data) ? parcel.data : null;
  const details = (
    <>
      <dl className={styles.route}>
        {rows.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd style={{ whiteSpace: 'pre-line' }}>{value}</dd></div>)}
      </dl>
      {shipment.pickup_photo_url && <ButtonLink wide newTab href={shipment.pickup_photo_url}>{t('business_shipments.pickup_photo')}</ButtonLink>}
      {shipment.delivery_photo_url && <ButtonLink wide newTab href={shipment.delivery_photo_url}>{t('business_shipments.delivery_photo')}</ButtonLink>}
      {active && driver?.phone && <ButtonLink wide href={`tel:${driver.phone}`}>{t('business_shipments.call_driver')}</ButtonLink>}
      {/* The map and the chat are of who asked for it. */}
      {active && shipment.requested_by === userId && <ButtonLink wide href={`/track/${rideId}`}>{t('business_shipment.follow')}</ButtonLink>}
      {ended && !isReturn && repeat === 'yes' && <Button look="primary" wide onClick={() => onRepeat(shipment)}>{t('business_shipments.repeat')}</Button>}
      {ended && !isReturn && repeat === 'later' && <p className={styles.text}>{t('business_shipments.repeat_later')}</p>}
    </>
  );

  return (
    <>
      {dialog}
      <Button small onClick={onBack}>{t('business_shipments.back')}</Button>
      <div className={styles.after}>
        <Card padded>
          <div className={styles.fields}>
            <div className={styles.cardHead}>
              <h2 ref={title} tabIndex={-1} className={styles.companyName}>{t('business_shipments.one', { reference: shipmentReference(rideId) })}</h2>
              <span role="status"><Badge tone={state.tone}>{t(state.textKey)}</Badge></span>
            </div>
            {shipment.search_ends_at && <p className={styles.text}>{t('business_shipments.search_ends', { time: formatProfileDate(shipment.search_ends_at, i18n.language, { hour: 'numeric', minute: '2-digit' }) })}</p>}
            {read.stale && <FormMessage tone="error">{t('business_shipments.stale')}</FormMessage>}
            {told && <FormMessage tone={told.tone}>{told.text}</FormMessage>}
            {!news && details}
          </div>
        </Card>
      </div>
      {news ? (
        <>
          <ShipmentParcel parcel={news} manages={manages} reload={async () => { void reload(); return reloadParcel(); }} onOpen={onOpen} />
          <Group title={t('business_shipments.details')}><Card padded><div className={styles.fields}>{details}</div></Card></Group>
        </>
      ) : parcel.failed && (
        <div className={styles.after}><WebErrorState compact title={t('business_parcel.failed')} onRetry={parcel.reload} retrying={parcel.busy} /></div>
      )}
      {/* The recipient of a return is the shop. */}
      {active && driver && !isReturn && (
        <Group title={t('business_shipments.link')} note={t('business_shipments.link_note')}>
          <Card padded>
            <div className={styles.fields}>
              <p className={styles.text}>{t(shipment.share_token ? 'business_shipments.link_on' : 'business_shipments.link_off')}</p>
              {shipment.share_token ? (
                <>
                  <Button wide busy={busy === 'send'} disabled={busy !== null && busy !== 'send'} onClick={() => { void link('send'); }}>{t('business_shipments.send')}</Button>
                  <Button wide look="danger" busy={busy === 'revoke'} disabled={busy !== null && busy !== 'revoke'} onClick={() => { void link('revoke'); }}>{t('business_shipments.revoke')}</Button>
                </>
              ) : (
                <Button wide busy={busy === 'renew'} disabled={busy !== null && busy !== 'renew'} onClick={() => { void link('renew'); }}>{t('business_shipments.renew')}</Button>
              )}
            </div>
          </Card>
        </Group>
      )}
      {shipment.can_hand_over && (
        <Group title={t('business_shipments.hand_over')} note={t('business_shipments.hand_over_note')}>
          <Card padded>
            <Fields>
              {people.failed ? (
                <WebErrorState compact title={t('business_shipments.people_failed')} onRetry={people.reload} retrying={people.busy} />
              ) : (
                <>
                  <SelectField id={`${id}-next`} label={t('business_shipments.hand_over_to')} value={next} onChange={(e) => setNext(e.target.value)}>
                    <option value="">{t('business_shipments.select_person')}</option>
                    {people.data?.filter((one) => one.canFollow && one.id !== shipment.followed_by).map((one) => <option key={one.id} value={one.id}>{one.name || noName}</option>)}
                  </SelectField>
                  <Button wide disabled={!next || (busy !== null && busy !== 'hand_over')} busy={busy === 'hand_over'} onClick={() => { void handOver(); }}>{t('business_shipments.hand_over_now')}</Button>
                </>
              )}
            </Fields>
          </Card>
        </Group>
      )}
      {shipment.can_cancel && (
        <div className={styles.pageEnd}>
          <Button wide look="danger" busy={busy === 'cancel'} disabled={busy !== null && busy !== 'cancel'} onClick={() => { void cancel(); }}>{t('business_shipments.cancel')}</Button>
        </div>
      )}
    </>
  );
}
