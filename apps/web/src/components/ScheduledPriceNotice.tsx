'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { scheduledPriceService, type ScheduledPriceChange } from '@tricigo/api';
import { formatCUP, formatTRC } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

const REFUSED: Record<string, string> = {
  question_gone: 'schedule.price_answer_gone',
  too_late: 'schedule.price_answer_gone',
  not_found: 'schedule.price_answer_gone',
  price_changed: 'schedule.price_answer_changed',
  rider_balance_too_low: 'schedule.price_answer_balance',
};
const LINE = { margin: '0 0 0.75rem', fontSize: '0.85rem', color: 'var(--text-primary)' } as const;
const BUTTON = {
  width: '100%', padding: '0.7rem', borderRadius: '0.75rem', border: '1px solid var(--primary)', fontWeight: 600, fontSize: '0.875rem',
} as const;

/**
 * What the forecast did to the price of a ride that waits for its hour (00832): it went down, or bad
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

  const money = (amount: number) => (ride.payment_method === 'tricicoin' ? formatTRC(amount) : formatCUP(amount));
  const amounts = change && { before: money(change.pays_before_cup), after: money(change.pays_after_cup) };
  const said = notice && <p role="alert" style={{ ...LINE, marginTop: '0.5rem' }}>{t(notice)}</p>;
  if (!change || !amounts) return said || null;

  if (change.status !== 'asked') {
    return (
      <>
        <p style={LINE}>{t(change.status === 'lowered' ? 'schedule.price_lowered' : 'schedule.price_accepted', amounts)}</p>
        {said}
      </>
    );
  }
  const cursor = answering ? 'not-allowed' : 'pointer';
  return (
    <div style={{ padding: '0.75rem', marginBottom: '0.75rem', borderRadius: '0.75rem', border: '1px solid var(--primary)' }}>
      <p style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-primary)' }}>{t('schedule.price_ask_title')}</p>
      <p style={{ ...LINE, marginTop: '0.25rem' }}>{t('schedule.price_ask_body', amounts)}</p>
      <button type="button" disabled={answering} onClick={() => void answer(true)} style={{ ...BUTTON, cursor, background: 'var(--primary)', color: 'var(--on-primary)' }}>
        {t('schedule.price_ask_yes', { after: amounts.after })}
      </button>
      <button type="button" disabled={answering} onClick={() => void answer(false)} style={{ ...BUTTON, cursor, marginTop: '0.5rem', background: 'transparent', color: 'var(--primary-text)' }}>
        {t('schedule.price_ask_no', { before: amounts.before })}
      </button>
      {said}
    </div>
  );
}
