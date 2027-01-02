'use client';

// A parcel the driver picked up and could not deliver (TG-447): what happened, how long the shop has to decide, and the
// way back. The server (00873) works the price out again and decides who may ask for it.

import { useEffect, useRef, useState } from 'react';
import { businessParcelService, type ShopParcel } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatTRC } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { WebErrorState } from '@/components/WebErrorState';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card, Group } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { useRead, useReadEvery, type ReadOutcome } from '@/lib/useRead';
import { shipmentErrorKey } from './shipmentErrors';
import { readParcel } from './shopParcel';

/** Whether there is something to say about it. Of one that was delivered in the end, nothing that was tried before. */
export const hasNews = (parcel: ShopParcel | null | undefined): parcel is ShopParcel =>
  !!parcel && parcel.state !== 'delivered' && parcel.state !== 'canceled'
  && (parcel.kind === 'return' || parcel.return !== null || (parcel.state !== 'to_pickup' && parcel.state !== 'on_board'));

const READ_MS = 15_000;

export function ShipmentParcel({ parcel, manages, reload, onOpen }: {
  parcel: ShopParcel;
  /** An admin of the business: the one who asks for a return, and who sees what it costs. */
  manages: boolean;
  /** Reads the parcel again, and what goes with it. */
  reload: () => Promise<ReadOutcome>;
  /** Shows another shipment: the return, or the one it brings back. */
  onOpen: (rideId: string) => void;
}) {
  const { t } = useTranslation('web');
  const { confirm, dialog } = useConfirmDialog();
  const { state, kind, return: back } = parcel;
  const coming = back?.status === 'authorized' || state === 'return_authorized';
  const undecided = kind === 'delivery' && !coming && (state === 'waiting' || state === 'support' || state === 'held');
  const quote = useRead(manages && undecided ? `${parcel.ride_id} ${state}` : null, () => businessParcelService.quoteReturn(parcel.ride_id), { refresh: true });
  const price = quote.data;
  // The server gives the code of a return with the shipment it brings back.
  const bringing = kind === 'return' && state !== 'returned' && state !== 'in_custody' && state !== 'held' && state !== 'to_pickup';
  const outbound = useRead(bringing ? parcel.outbound_ride_id : null, readParcel, { refresh: true });
  const code = bringing ? outbound.data?.return?.code : state === 'return_authorized' && back?.code;
  // The shop needs it at its door: it is asked until it comes.
  useReadEvery(outbound, bringing && !code ? READ_MS : null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const once = useOneAtATime();
  const news = useRef<HTMLParagraphElement>(null);
  const wasUndecided = useRef(undecided);
  // The button that had the focus is gone with what it did.
  useEffect(() => {
    if (wasUndecided.current && !undecided && document.activeElement === document.body) news.current?.focus();
    wasUndecided.current = undecided;
  }, [undecided]);

  const ask = () => once(async () => {
    if (!price) return;
    const { fare_cup: fare, uncovered_cup: owed } = price;
    const message = [t('business_parcel.ask_text'), owed > 0 && t('business_parcel.ask_owed', { amount: formatTRC(owed) })].filter(Boolean).join('\n\n');
    if (!await confirm({ title: t('business_parcel.ask_title', { price: formatTRC(fare) }), message, confirmLabel: t('business_parcel.ask_yes'), cancelLabel: t('business_parcel.ask_no') })) return;
    setRefusal(null);
    setBusy(true);
    try {
      await businessParcelService.authorizeReturn(parcel.ride_id, fare);
    } catch (err) {
      console.error('The return was not asked for:', err);
      // If it was, the parcel says so and this is not shown.
      setRefusal(t(shipmentErrorKey(err)));
    }
    await Promise.all([reload(), quote.reload()]);
    setBusy(false);
  });

  const minutes = parcel.wait_left_s === null ? null : Math.ceil(parcel.wait_left_s / 60);
  const line = coming ? t(back?.status === 'authorized' ? 'business_parcel.return_soon' : 'business_parcel.return_moving')
    : state === 'returned' ? t('business_parcel.returned_text')
      : state === 'in_custody' ? t('business_parcel.in_custody_text')
        : state === 'at_door' ? t('business_parcel.at_door_text')
          : kind === 'return' ? t(undecidedReturn(state) ? 'business_parcel.return_stuck' : 'business_parcel.return_moving')
            : state === 'waiting' ? (minutes ? t('business_parcel.waiting_text', { minutes }) : t('business_parcel.waiting_over'))
              : state === 'held' ? t('business_parcel.held_text') : t('business_parcel.support_text');

  return (
    <Group title={t('business_parcel.title')}>
      {dialog}
      <Card padded>
        <div className={styles.fields}>
          {parcel.reason && <p className={styles.textStrong}>{t(`business_parcel.reason_${parcel.reason}`)}</p>}
          <p ref={news} tabIndex={-1} role="status" className={styles.text}>{line}</p>
          {parcel.reason === 'nobody_there' && <p className={styles.text}>{t('business_parcel.calls', { calls: parcel.failed_contacts })}</p>}
          {parcel.note && <p className={styles.text} style={{ whiteSpace: 'pre-line' }}>{t('business_parcel.note', { note: parcel.note })}</p>}
          {back?.status === 'failed' && undecided && <FormMessage tone="error">{t('business_parcel.return_failed')}</FormMessage>}
          {code && (
            <>
              <dl className={styles.route}><div><dt>{t('business_parcel.code')}</dt><dd className={styles.textStrong}>{code}</dd></div></dl>
              <p className={styles.text}>{t('business_parcel.code_text')}</p>
            </>
          )}
          {bringing && !code && (outbound.failed || outbound.stale) && <WebErrorState compact title={t('business_parcel.code_failed')} onRetry={outbound.reload} retrying={outbound.busy} />}
          {(coming || state === 'returned') && back && back.fare_cup !== null && (
            <dl className={styles.route}>
              <div><dt>{t('business_parcel.price')}</dt><dd>{formatTRC(back.fare_cup)}</dd></div>
              {back.covered_cup !== null && back.fare_cup > back.covered_cup && (
                <div><dt>{t('business_parcel.owed')}</dt><dd>{formatTRC(back.fare_cup - back.covered_cup)}</dd></div>
              )}
            </dl>
          )}
          {back?.ride_id && <Button wide onClick={() => onOpen(back.ride_id!)}>{t('business_parcel.see_return')}</Button>}
          {parcel.outbound_ride_id && <Button wide onClick={() => onOpen(parcel.outbound_ride_id!)}>{t('business_parcel.see_outbound')}</Button>}
          {state === 'in_custody' && <ButtonLink wide href="/support">{t('business_parcel.write_support')}</ButtonLink>}
          {undecided && !manages && <p className={styles.text}>{t('business_parcel.ask_admin')}</p>}
          {undecided && manages && (quote.failed ? (
            <WebErrorState compact title={t('business_parcel.price_failed')} onRetry={quote.reload} retrying={quote.busy} />
          ) : !price ? (
            <p className={styles.text}>{t('business_parcel.price_loading')}</p>
          ) : (
            <>
              <dl className={styles.route}>
                <div><dt>{t('business_parcel.price')}</dt><dd>{formatTRC(price.fare_cup)}</dd></div>
                {price.uncovered_cup > 0 && <div><dt>{t('business_parcel.covered')}</dt><dd>{formatTRC(price.covered_cup)}</dd></div>}
                {price.uncovered_cup > 0 && <div><dt>{t('business_parcel.owed')}</dt><dd>{formatTRC(price.uncovered_cup)}</dd></div>}
              </dl>
              {refusal && <FormMessage tone="error">{refusal}</FormMessage>}
              {price.missing_cup > 0 ? (
                <>
                  <FormMessage tone="error">{t('business_parcel.missing', { amount: formatTRC(price.missing_cup) })}</FormMessage>
                  <ButtonLink look="primary" wide href="/profile/corporate">{t('business_parcel.top_up')}</ButtonLink>
                </>
              ) : (
                <Button look="primary" wide busy={busy} onClick={() => { void ask(); }}>{t('business_parcel.ask')}</Button>
              )}
            </>
          ))}
        </div>
      </Card>
    </Group>
  );
}

/** A return that could not be handed back either: support decides, and there is no return of a return. */
const undecidedReturn = (state: ShopParcel['state']) => state === 'waiting' || state === 'support' || state === 'held';
