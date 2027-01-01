'use client';

// What the business has not paid (TG-447): the waits at its door and the part of a return its balance did not cover. At
// the limit nobody asks for shipments until all of it is paid, so the only thing to press pays all of it.

import { useEffect, useRef, useState } from 'react';
import { businessParcelService, type BusinessPending } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { formatTRC, newRequestId } from '@tricigo/utils';
import { useConfirmDialog } from '@/components/ConfirmDialog';
import { FormMessage } from '@/components/FormField';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Card, Group, List, Row } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';
import { formatProfileDate } from '@/lib/profileDate';
import { useOneAtATime } from '@/lib/useOneAtATime';
import type { ReadOutcome } from '@/lib/useRead';
import { codeOf, isRefusal, shipmentErrorKey } from './shipmentErrors';
import { shipmentReference } from './shipmentsCsv';

export function ShipmentDebt({ businessId, pending, shown, reload, onPaid }: {
  businessId: string;
  pending: BusinessPending;
  /** Without it, only that it was paid is said. */
  shown: boolean;
  reload: () => Promise<ReadOutcome>;
  onPaid: (now: BusinessPending) => void;
}) {
  const { t, i18n } = useTranslation('web');
  const { confirm, dialog } = useConfirmDialog();
  const once = useOneAtATime();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'error' | 'success'; text: string; topUp?: boolean } | null>(null);
  /** Sent, and nobody knows if it was done: the same amount goes again with the same key, and the server pays it once. */
  const sent = useRef<{ amount: number; key: string } | null>(null);
  const message = useRef<HTMLDivElement>(null);
  // The button that had the focus is gone with the debt.
  useEffect(() => { if (said && !busy && document.activeElement === document.body) message.current?.focus(); }, [said, busy]);
  const { owed_cup: owed, committed_cup: committed, blocked, lines } = pending;

  // Its answer was lost, and there is nothing left to pay: it was done.
  useEffect(() => {
    if (!sent.current || owed > 0) return;
    sent.current = null;
    setSaid({ tone: 'success', text: t('business_debt.paid') });
  }, [owed, t]);

  const pay = () => once(async () => {
    const amount = sent.current?.amount ?? owed;
    if (!await confirm({ title: t('business_debt.pay_ask', { amount: formatTRC(amount) }), message: t('business_debt.pay_text'), confirmLabel: t('business_debt.pay_yes'), cancelLabel: t('business_debt.pay_no') })) return;
    const request = sent.current ?? { amount, key: newRequestId() };
    sent.current = request;
    setSaid(null);
    setBusy(true);
    try {
      const now = await businessParcelService.payPending(businessId, request.amount, request.key);
      sent.current = null;
      onPaid(now);
      setSaid({ tone: 'success', text: t('business_debt.paid') });
    } catch (err) {
      console.error('The payment has no answer:', err);
      if (isRefusal(err)) sent.current = null;
      const funds = codeOf(err) === 'BUSINESS_INSUFFICIENT_FUNDS';
      setSaid({ tone: 'error', text: t(!isRefusal(err) ? 'business_debt.no_answer' : funds ? 'business_debt.error_funds' : shipmentErrorKey(err)), topUp: funds });
      await reload();
    } finally {
      setBusy(false);
    }
  });

  if (shown ? owed === 0 && !blocked && !said : said?.tone !== 'success') return null;
  return (
    <Group title={t('business_debt.title')}>
      {dialog}
      <Card padded>
        <div className={styles.fields}>
          {owed > 0 && <p className={styles.textStrong}>{t('business_debt.owed', { amount: formatTRC(owed) })}</p>}
          {blocked && <p className={styles.text}>{t(owed > 0 ? 'business_debt.blocked' : committed > 0 ? 'business_debt.blocked_committed' : 'business_debt.blocked_limit')}</p>}
          {committed > 0 && <p className={styles.text}>{t('business_debt.committed', { amount: formatTRC(committed) })}</p>}
          {said && <div ref={message} tabIndex={-1}><FormMessage tone={said.tone}>{said.text}</FormMessage></div>}
          {said?.topUp && <ButtonLink wide href="/profile/corporate">{t('business_parcel.top_up')}</ButtonLink>}
          {owed > 0 && <Button look={blocked ? 'primary' : 'secondary'} wide busy={busy} onClick={() => { void pay(); }}>{t('business_debt.pay', { amount: formatTRC(sent.current?.amount ?? owed) })}</Button>}
        </div>
      </Card>
      {lines.length > 0 && (
        <div className={styles.after}>
          <List label={t('business_debt.lines')}>
            {lines.map((one) => (
              <Row
                key={one.ride_id}
                title={t(`business_debt.line_${one.kind}`)}
                detail={`${shipmentReference(one.ride_id)} · ${formatProfileDate(one.created_at, i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })}`}
                end={<span className={styles.textStrong}>{formatTRC(one.amount_cup - one.paid_cup)}</span>}
              />
            ))}
          </List>
        </div>
      )}
    </Group>
  );
}
