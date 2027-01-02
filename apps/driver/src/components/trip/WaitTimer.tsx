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
 *     the ones the server uses (useWaitRules, waitRateAt), in the ride's currency per minute.
 *
 * Scheduled rides (00740): the wait starts as the server charges it (waitStartsAt), the arrival
 * or the agreed hour of a scheduled ride the driver reached early. Until then the counter stays at
 * 00:00 and says from when it counts; the rate is the one of the band the wait starts in.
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
import { driverRideAmount, formatTime } from '@tricigo/utils';
import { waitBoxText, waitRateAt, waitReading, type WaitRules } from '@/utils/waitReading';

interface WaitTimerProps {
  /**
   * When the wait starts as the server charges it (waitStartsAt, 00740): rides.driver_arrived_at,
   * or the agreed hour of a scheduled ride reached early. Null until the trip row that carries the
   * arrival arrives.
   */
  startsAt: string | null | undefined;
  /** The server's wait rules for the ride's service (useWaitRules). */
  rules: WaitRules;
  /** How the passenger pays: the rate is said in that currency. */
  paymentMethod: string | null | undefined;
}

export function WaitTimer({ startsAt, rules, paymentMethod }: WaitTimerProps) {
  const { t } = useTranslation('driver');
  const [now, setNow] = useState(() => serverNowMs());

  useEffect(() => {
    setNow(serverNowMs());
    const interval = setInterval(() => setNow(serverNowMs()), 1000);
    return () => clearInterval(interval);
  }, [startsAt]);

  const reading = waitReading(startsAt, rules.freeMinutes, now, rules.maxBillableMinutes);
  // The rate of the band the wait started in: 0 charges nothing; null is not known yet.
  const box = waitBoxText(reading, rules, waitRateAt(rules, startsAt), (cup) => driverRideAmount({ payment_method: paymentMethod }, cup));
  // A scheduled ride reached before its hour: nothing counts yet (00740).
  const startMs = startsAt ? Date.parse(startsAt) : NaN;
  const notStarted = Number.isFinite(startMs) && startMs > now;
  const charging = box.tone === 'charging';

  // 12% alpha on the family color is enough to read as a tinted card on
  // the dark map surface without competing with the timer numbers.
  const containerBg = charging
    ? `${midnightEmber.state.danger}1F`
    : `${midnightEmber.state.success}1F`; // ~12%
  const statusColor = box.tone === 'neutral'
    ? midnightEmber.map.text.secondary
    : charging ? midnightEmber.state.danger : midnightEmber.state.success;

  const time = notStarted ? '00:00' : box.time;
  const status = notStarted
    ? t('trip.wait_starts_at', { time: formatTime(startsAt as string), defaultValue: 'La espera cuenta desde las {{time}}' })
    : t(box.status.key, box.status.params);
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
