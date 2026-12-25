import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { scheduledPriceService, type ScheduledPriceChange } from '@tricigo/api';
import { formatCUP, formatTRC, logger } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

const REFUSED: Record<string, string> = {
  question_gone: 'schedule.price_answer_gone',
  too_late: 'schedule.price_answer_gone',
  not_found: 'schedule.price_answer_gone',
  price_changed: 'schedule.price_answer_changed',
  rider_balance_too_low: 'schedule.price_answer_balance',
};

/**
 * What the forecast did to the price of a ride that waits for its hour (00835): it went down, or bad
 * weather is expected and the rider decides whether it goes up. It is read again whenever the detail reads
 * the ride (`ride` is another object). `onAnswered` reads the ride, whose price may be another one.
 */
export function ScheduledPriceNotice({ ride, onAnswered }: { ride: Ride; onAnswered: () => void }) {
  const { t } = useTranslation('common');
  const [change, setChange] = useState<ScheduledPriceChange | null>(null);
  const [answering, setAnswering] = useState<'yes' | 'no' | null>(null);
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

  const answer = async (accept: boolean) => {
    if (!change || answering) return;
    setAnswering(accept ? 'yes' : 'no');
    setNotice(null);
    try {
      await scheduledPriceService.answer(change.id, accept);
    } catch (err) {
      const refused = REFUSED[(err as { code?: string } | null)?.code ?? ''];
      if (!refused) logger.warn('Could not answer about the price of a scheduled ride', { rideId, error: String(err) });
      setNotice(refused ?? 'schedule.price_answer_failed');
    }
    // Also after a failure: the answer may have arrived and only its reply was lost.
    await read();
    setAnswering(null);
    onAnswered();
  };

  const money = (amount: number) => (ride.payment_method === 'tricicoin' ? formatTRC(amount) : formatCUP(amount));
  const amounts = change && { before: money(change.pays_before_cup), after: money(change.pays_after_cup) };
  const said = notice && (
    <Text variant="bodySmall" className="mt-2" accessibilityRole="alert" accessibilityLiveRegion="polite">{t(notice)}</Text>
  );
  if (!change || !amounts) return said ? <View className="mb-3">{said}</View> : null;

  if (change.status !== 'asked') {
    return (
      <View className="mb-3">
        <Text variant="bodySmall">{t(change.status === 'lowered' ? 'schedule.price_lowered' : 'schedule.price_accepted', amounts)}</Text>
        {said}
      </View>
    );
  }
  return (
    <View className="mb-3 rounded-2xl border border-primary-500 bg-primary-500/[0.08] p-3">
      <Text variant="label">{t('schedule.price_ask_title')}</Text>
      <Text variant="bodySmall" className="mt-1 mb-3">{t('schedule.price_ask_body', amounts)}</Text>
      <View className="gap-2">
        <Button
          title={t('schedule.price_ask_yes', { after: amounts.after })}
          fullWidth
          loading={answering === 'yes'}
          disabled={answering !== null}
          onPress={() => void answer(true)}
        />
        <Button
          title={t('schedule.price_ask_no', { before: amounts.before })}
          variant="outline"
          fullWidth
          loading={answering === 'no'}
          disabled={answering !== null}
          onPress={() => void answer(false)}
        />
      </View>
      {said}
    </View>
  );
}
