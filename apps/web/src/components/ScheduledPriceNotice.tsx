'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { scheduledPriceService, type ScheduledPriceChange } from '@tricigo/api';
import { rideAmountFormatter } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import './part-card.css';

const REFUSED: Record<string, string> = {
  question_gone: 'schedule.price_answer_gone',
  too_late: 'schedule.price_answer_gone',
  not_found: 'schedule.price_answer_gone',
  price_changed: 'schedule.price_answer_changed',
  rider_balance_too_low: 'schedule.price_answer_balance',
};

const GAP = { marginTop: '0.625rem' } as const;

/**
 * What the forecast did to the price of a ride that waits for its hour (00873): it went down, or bad
 * weather is expected and the rider decides whether it goes up. It is read again whenever the detail reads
 * the ride (`ride` is another object). `onAnswered` reads the ride, whose price may be another one.
 */
export function ScheduledPriceNotice({ ride, onAnswered }: { ride: Ride; onAnswered: () => void }) {
  const { t } = useTranslation('common');
  const [change, setChange] = useState<ScheduledPriceChange | null>(null);
  const [answering, setAnswering] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const lastRead = useRef(0);
  const rideId = ride.id;

  const read = useCallback(async () => {
    const turn = ++lastRead.current;
    const all = await scheduledPriceService.getMine();
    // Unread: what is on screen stays. Only the last read counts.
    if (all && turn === lastRead.current) setChange(all.find((c) => c.ride_id === rideId) ?? null);
  }, [rideId]);
  useEffect(() => {
    const turns = lastRead;
    void read();
    return () => { turns.current++; };
  }, [read, ride]);

  async function answer(accept: boolean) {
    if (!change || answering) return;
    setAnswering(true);
    setNotice(null);
    try {
      await scheduledPriceService.answer(change.id, accept);
    } catch (err) {
      setNotice(REFUSED[(err as { code?: string } | null)?.code ?? ''] ?? 'schedule.price_answer_failed');
    }
    // Also after a failure: the answer may have arrived and only its reply was lost.
    await read();
    setAnswering(false);
    onAnswered();
  }

  const money = rideAmountFormatter(ride);
  const amounts = change && { before: money(change.pays_before_cup), after: money(change.pays_after_cup) };
  const said = notice && <p role="alert" className="part-error">{t(notice)}</p>;
  if (!change || !amounts) return said || null;

  if (change.status !== 'asked') {
    return (
      <>
        <p className="part-text" style={GAP}>{t(change.status === 'lowered' ? 'schedule.price_lowered' : 'schedule.price_accepted', amounts)}</p>
        {said}
      </>
    );
  }
  return (
    <div style={GAP}>
      <p className="part-title">{t('schedule.price_ask_title')}</p>
      <p className="part-text">{t('schedule.price_ask_body', amounts)}</p>
      <div className="part-buttons">
        <button type="button" className="part-btn part-btn--primary" disabled={answering} onClick={() => void answer(true)}>
          {t('schedule.price_ask_yes', { after: amounts.after })}
        </button>
        <button type="button" className="part-btn" disabled={answering} onClick={() => void answer(false)}>
          {t('schedule.price_ask_no', { before: amounts.before })}
        </button>
      </div>
      {said}
    </div>
  );
}
