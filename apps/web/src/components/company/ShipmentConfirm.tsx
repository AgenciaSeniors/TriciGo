'use client';

// The last step of a shipment of a business (TG-446): the vehicle, the price of the server and a press
// that says yes to it. A price is worth ten minutes, and it is of one route and one vehicle: with another
// one, or when it is over, there is nothing to confirm until a new one arrives.

import { useCallback, useEffect, useRef, useState } from 'react';
import { businessDeliveryService, deliveryService, type BusinessPickup, type BusinessQuote } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { ServiceTypeSlug } from '@tricigo/types';
import { deliveryAmount, deliveryVehicleOptions, deliveryVehicleToSlug, formatDistance, formatPhoneForDisplay, formatTRC, normalizeRecipientPhone, PACKAGE_CATEGORY_LABELS } from '@tricigo/utils';
import { DeliveryVehiclePicker, reasonLang } from '@/components/DeliveryVehiclePicker';
import { FormButton, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useRead } from '@/lib/useRead';
import { useShownAddress } from '@/lib/useShownAddress';
import type { AddressPoint } from './AddressPoint';
import { parcelSpecs, type ParcelFields } from './parcelDetails';
import { codeOf, NO_LONGER_ALLOWED, shipmentErrorKey } from './shipmentErrors';

/** What business_quotes gives a price (00846). */
const PRICE_LIFE_MS = 10 * 60_000;
const TICK_MS = 5_000;

/**
 * Since a price was asked for. A browser does not read the hour of the server, and the one of a computer
 * in Cuba can be an hour ahead: against expires_at, a new price would be over. So the time that passed is
 * counted, by two clocks: one stops while the computer sleeps, and the other one can be changed by hand.
 */
interface Moment { steady: number; clock: number }
const moment = (): Moment => ({ steady: performance.now(), clock: Date.now() });
const leftMs = (asked: Moment) => PRICE_LIFE_MS - Math.max(performance.now() - asked.steady, Date.now() - asked.clock);

type Price = { quote: BusinessQuote; asked: Moment; of: ServiceTypeSlug };

export function ShipmentConfirm({ userId, businessId, pickup, dropoff, fields, service, onService, round, sending, refusal, onEdit, onConfirm, onNotAllowed }: {
  userId: string;
  businessId: string;
  pickup: BusinessPickup;
  dropoff: AddressPoint;
  fields: ParcelFields;
  /** The vehicle the person chose, if they did. */
  service: ServiceTypeSlug | null;
  onService: (service: ServiceTypeSlug) => void;
  /** Another number asks for a new price. */
  round: number;
  sending: boolean;
  /** What the server said of the last confirmation. */
  refusal: string | null;
  onEdit: (step: 'parcel' | 'destination') => void;
  onConfirm: (quote: BusinessQuote, service: ServiceTypeSlug) => void;
  onNotAllowed: () => void;
}) {
  const { t, i18n } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const lang = reasonLang(i18n.language);

  // Unknown, they stop nobody: the server looks at the parcel again.
  const caps = useRead(userId, () => deliveryService.getCargoVehicleCaps());
  const bicycle = useRead(userId, (id) => deliveryService.canOrderBicycle(id));
  const options = deliveryVehicleOptions(caps.data ?? null, parcelSpecs(fields), { includeBicycle: bicycle.data === true });
  const fits = options.filter((option) => option.compatibility.compatible).map((option) => deliveryVehicleToSlug(option.type));
  const chosen = caps.data === undefined && !caps.failed ? null
    : service && fits.includes(service) ? service
      : fits.find((slug) => slug !== 'bicicleta_envio') ?? fits[0] ?? null;

  const [price, setPrice] = useState<Price | { failed: unknown } | null>(null);
  /** Which question is the last one: the answer of an older one is dropped. */
  const turn = useRef(0);
  const drop = useCallback(() => { turn.current++; }, []);
  const notAllowed = useRef(onNotAllowed);
  notAllowed.current = onNotAllowed;
  const ask = useCallback(async () => {
    const mine = ++turn.current;
    setPrice(null);
    if (!chosen) return;
    const asked = moment();
    try {
      const quote = await businessDeliveryService.quote(businessId, chosen, { lat: pickup.lat, lng: pickup.lng }, { lat: dropoff.lat, lng: dropoff.lng });
      if (mine === turn.current) setPrice({ quote, asked, of: chosen });
    } catch (err) {
      if (mine !== turn.current) return;
      console.error('No price:', err);
      setPrice({ failed: err });
      if (NO_LONGER_ALLOWED.includes(codeOf(err))) notAllowed.current();
    }
  }, [businessId, chosen, pickup.lat, pickup.lng, dropoff.lat, dropoff.lng]);
  useEffect(() => {
    void ask();
    return drop;
  }, [ask, drop, round]);

  const quoted = price && 'quote' in price ? price : null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!quoted) return;
    const timer = setInterval(() => tick((n) => n + 1), TICK_MS);
    return () => clearInterval(timer);
  }, [quoted]);
  const over = !!quoted && leftMs(quoted.asked) <= 0;
  const live = quoted && !over ? quoted : null;
  const fare = live && formatTRC(live.quote.fare_cup);

  const confirm = () => {
    // The page may not have been drawn since it was over.
    if (!live || sending) return;
    if (leftMs(live.asked) <= 0) tick((n) => n + 1);
    else onConfirm(live.quote, live.of);
  };
  const missing = live && !live.quote.enough_funds ? t('business_shipment.error.funds') : !live ? t('business_shipment.no_price') : null;

  const size = [fields.lengthCm, fields.widthCm, fields.heightCm].map((raw) => deliveryAmount(raw, 'measure') ?? '–');
  const details: [string, string][] = [
    [t('business_shipment.pickup'), `${pickup.name}\n${shownAddress(pickup.address)}`],
    [t('business_shipment.recipient_short'), `${fields.recipientName.trim()}\n${formatPhoneForDisplay(normalizeRecipientPhone(fields.recipientPhone))}`],
    [t('business_shipment.parcel'), [fields.category && PACKAGE_CATEGORY_LABELS[fields.category][lang], fields.description.trim()].filter(Boolean).join('\n')],
    [t('business_shipment.instructions_short'), fields.instructions.trim()],
    [t('business_shipment.weight'), fields.weightKg.trim()],
    [t('business_shipment.size_short'), size.some((cm) => cm !== '–') ? size.join(' × ') : ''],
  ];
  const where: [string, string][] = [
    [t('business_shipment.address'), shownAddress(dropoff.address)],
    [t('business_shipment.notes_short'), fields.dropoffNotes.trim()],
  ];
  const list = (rows: [string, string][]) => (
    <dl className={styles.route}>
      {rows.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd style={{ whiteSpace: 'pre-line' }}>{value}</dd></div>)}
    </dl>
  );

  return (
    <>
      <Group title={t('business_shipment.parcel')} action={<Button small disabled={sending} aria-label={t('business_shipment.edit_parcel')} onClick={() => onEdit('parcel')}>{t('business_shipment.edit')}</Button>}>
        <Card padded>{list(details)}</Card>
      </Group>
      <Group title={t('business_shipment.destination')} action={<Button small disabled={sending} aria-label={t('business_shipment.edit_destination')} onClick={() => onEdit('destination')}>{t('business_shipment.edit')}</Button>}>
        <Card padded>{list(where)}</Card>
      </Group>
      <Group title={t('business_shipment.vehicle')} note={caps.failed ? t('book.delivery_caps_unknown') : undefined}>
        <DeliveryVehiclePicker
          selected={chosen ?? 'mensajeria'}
          onSelect={(slug) => { if (!sending) onService(slug); }}
          options={options}
          lang={lang}
          priceFor={(slug) => (slug === live?.of ? fare : null)}
          noVehicleFitsText={t('business_shipment.no_vehicle')}
        />
      </Group>
      <Group title={t('business_shipment.price')}>
        <Card padded>
          {price && 'failed' in price ? (
            <>
              <FormMessage tone="error">{t(shipmentErrorKey(price.failed))}</FormMessage>
              <div className={styles.after}><Button onClick={() => { void ask(); }}>{t('business_shipment.ask_again')}</Button></div>
            </>
          ) : over ? (
            <>
              <p role="status" className={styles.text}>{t('business_shipment.price_over')}</p>
              <div className={styles.after}><Button onClick={() => { void ask(); }}>{t('business_shipment.new_price')}</Button></div>
            </>
          ) : live ? (
            <>
              <p role="status" className={styles.stateTitle} style={{ fontSize: 'var(--text-2xl)' }}>{fare}</p>
              <p className={styles.text}>
                {t('business_shipment.route', { distance: formatDistance(live.quote.distance_m), min: Math.max(1, Math.round(live.quote.duration_s / 60)) })}
                {' · '}
                {t('business_shipment.price_left', { min: Math.ceil(leftMs(live.asked) / 60_000) })}
              </p>
              {!live.quote.enough_funds && <div className={styles.after}><Button onClick={() => { void ask(); }}>{t('business_shipment.ask_again')}</Button></div>}
              {live.quote.surge_multiplier > 1 && <p className={styles.text}>{t('business_shipment.weather')}</p>}
            </>
          ) : (
            <p role="status" className={styles.text}>{t(chosen || caps.busy ? 'business_shipment.asking' : 'business_shipment.no_vehicle')}</p>
          )}
        </Card>
        {refusal && <FormMessage tone="error">{refusal}</FormMessage>}
        <div className={styles.after}>
          <FormButton id="shipment-confirm" onClick={confirm} disabled={missing !== null} missing={missing} busy={sending}>
            {sending ? t('business_shipment.sending') : fare ? t('business_shipment.confirm', { price: fare }) : t('business_shipment.confirm_plain')}
          </FormButton>
          {live && !missing && <p className={styles.groupNote}>{t('business_shipment.reserve')}</p>}
        </div>
      </Group>
    </>
  );
}
