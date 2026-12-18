/**
 * WaitTimer — Midnight Ember edition (PR-B).
 *
 * The wait at the pickup: the first `freeMinutes` are free, then each minute is charged.
 *
 * TG-96 point 13 (from Lucía's TG-108 branch):
 *   - The box shows as soon as the step is arrived_at_pickup. The answer to «Llegué» carries the
 *     status but not driver_arrived_at, which comes with the next read of the trip: the box used to
 *     appear seconds later and push the sheet down under the driver's finger (on 6/12 a tap meant
 *     for another button opened the chat). It now says the arrival time is on its way.
 *   - It keeps the same three rows (counter, status, rule) in every state, so the count starting,
 *     or the free time running out, moves nothing below it.
 *   - The count runs on the server's clock (serverNowMs): driver_arrived_at is a server time and the
 *     server charges the wait with its own clock. A phone running ahead showed minutes that the
 *     server does not count.
 *   - «Gratis (3 min)» said neither that 3 minutes were left nor what came after: it says the free
 *     time left (m:ss) and the server's rule after it: each minute charged, up to the most the
 *     server charges (max_billable_wait_minutes), and when that is reached; or that the wait is not
 *     charged when the rate of the band it started in is 0 (a 0 rate charges 0). While the rate is
 *     not known, it only says the wait may be charged. The free minutes, the cap and the rate are
 *     the ones the server uses (useWaitRules, waitRateAt), formatted in CUP per minute.
 *
 * TG-90 (00740): a scheduled ride opens its search 20 minutes early, so a driver can reach it before
 * the agreed hour. The server counts the wait (charge, rate band and verified no-show) from the later
 * of the arrival and the hour (_ride_wait_starts_at). Until the hour the box shows 00:00 and says
 * from when the wait counts; from then on it counts from the hour.
 *
 * v2 tokenization: container bg follows the `state.success` / `state.danger` family, the border
 * `midnightEmber.map.line.hairline`, the counter `midnightEmber.text.dataLg`.
 */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { serverNowMs } from '@tricigo/api/serverClock';
import { waitStartsAt } from '@tricigo/utils';
import { waitBoxText, waitRateAt, waitReadingFrom, type WaitRules } from '@/utils/waitReading';

interface WaitTimerProps {
  /** rides.driver_arrived_at, or null until the trip row that carries it arrives. */
  arrivedAt: string | null | undefined;
  /** rides.scheduled_at of a scheduled ride; null or absent for a ride asked for now. */
  scheduledAt?: string | null;
  /** The server's wait rules for the ride's service (useWaitRules). */
  rules: WaitRules;
}

export function WaitTimer({ arrivedAt, scheduledAt, rules }: WaitTimerProps) {
  const { t } = useTranslation('driver');
  const [now, setNow] = useState(() => serverNowMs());

  useEffect(() => {
    setNow(serverNowMs());
    const interval = setInterval(() => setNow(serverNowMs()), 1000);
    return () => clearInterval(interval);
  }, [arrivedAt, scheduledAt]);

  // When the server starts the wait: the arrival, or the agreed hour of a scheduled ride reached early.
  const startsAt = waitStartsAt({ driver_arrived_at: arrivedAt, is_scheduled: !!scheduledAt, scheduled_at: scheduledAt });
  const reading = waitReadingFrom(arrivedAt, startsAt, rules.freeMinutes, now, rules.maxBillableMinutes);
  // The rate of the band the wait started in, as the server picks it: 0 charges nothing; null is not known yet.
  const box = waitBoxText(reading, rules, waitRateAt(rules, startsAt));
  const charging = box.tone === 'charging';

  // 12% alpha on the family color is enough to read as a tinted card on
  // the dark map surface without competing with the timer numbers.
  const containerBg = charging
    ? `${midnightEmber.state.danger}1F`
    : `${midnightEmber.state.success}1F`; // ~12%
  const statusColor = box.tone === 'neutral'
    ? midnightEmber.map.text.secondary
    : charging ? midnightEmber.state.danger : midnightEmber.state.success;

  const time = box.time;
  const status = t(box.status.key, box.status.params);
  const rule = t(box.rule.key, box.rule.params);

  return (
    <View
      testID="trip-wait-timer"
      style={{
        backgroundColor: containerBg,
        borderColor: midnightEmber.map.line.hairline,
        borderWidth: 1,
        borderRadius: midnightEmber.radius.card,
        padding: 12,
        marginBottom: 12,
        alignItems: 'center',
      }}
    >
      <Text variant="caption" color="inverse" className="opacity-60 mb-1">
        {t('trip.waiting_passenger', { defaultValue: 'Esperando' })}
      </Text>
      <Text
        testID="wait-row-time"
        style={{
          ...midnightEmber.text.dataLg,
          color: midnightEmber.map.text.primary,
        }}
      >
        {time}
      </Text>
      <Text
        testID="wait-row-status"
        variant="caption"
        numberOfLines={1}
        style={{ color: statusColor, marginTop: 4, fontWeight: '600' }}
      >
        {status}
      </Text>
      <Text
        testID="wait-row-rule"
        variant="caption"
        numberOfLines={2}
        style={{ color: midnightEmber.map.text.secondary, marginTop: 2, minHeight: 32, lineHeight: 16, textAlign: 'center' }}
      >
        {rule}
      </Text>
    </View>
  );
}
