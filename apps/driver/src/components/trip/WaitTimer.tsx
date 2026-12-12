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
 *     the ones the server uses (useWaitRules, waitRateAt). It shows no amount.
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
import { waitRateAt, waitReading, type WaitRules } from '@/utils/waitReading';

interface WaitTimerProps {
  /** rides.driver_arrived_at, or null until the trip row that carries it arrives. */
  arrivedAt: string | null | undefined;
  /** The server's wait rules for the ride's service (useWaitRules). */
  rules: WaitRules;
}

export function WaitTimer({ arrivedAt, rules }: WaitTimerProps) {
  const { freeMinutes, maxBillableMinutes } = rules;
  const { t } = useTranslation('driver');
  const [now, setNow] = useState(() => serverNowMs());

  useEffect(() => {
    setNow(serverNowMs());
    const interval = setInterval(() => setNow(serverNowMs()), 1000);
    return () => clearInterval(interval);
  }, [arrivedAt]);

  const reading = waitReading(arrivedAt, freeMinutes, now, maxBillableMinutes);
  const max = maxBillableMinutes;
  // The rate of the band the wait started in: 0 charges nothing; null is not known yet.
  const rate = waitRateAt(rules, arrivedAt);
  const notCharged = max <= 0 || rate === 0;
  const charging = reading.kind === 'charging' && !notCharged;

  // 12% alpha on the family color is enough to read as a tinted card on
  // the dark map surface without competing with the timer numbers.
  const containerBg = charging
    ? `${midnightEmber.state.danger}1F`
    : `${midnightEmber.state.success}1F`; // ~12%
  const statusColor = reading.kind === 'pending'
    ? midnightEmber.map.text.secondary
    : charging ? midnightEmber.state.danger : midnightEmber.state.success;

  const time = reading.kind === 'pending' ? '--:--' : reading.elapsed;
  const status = reading.kind === 'pending'
    ? t('trip.wait_starting', { defaultValue: 'Confirmando la hora de llegada…' })
    : reading.kind === 'free'
      ? t('trip.wait_free_left', { time: reading.freeLeft, defaultValue: 'Espera gratis: quedan {{time}}' })
      // Time past the free minutes, not an amount: the server also caps what it charges.
      : t('trip.wait_past_free', { count: reading.pastFreeMinutes, defaultValue: 'Pasado el tiempo gratis: {{count}} min' });
  // The rule the server charges with (_wait_charge_for): at most `max` minutes, at the band's rate.
  const rule = reading.kind === 'pending'
    ? t('trip.wait_first_free', { minutes: freeMinutes, defaultValue: 'Los primeros {{minutes}} min son gratis' })
    : reading.kind === 'free'
      ? notCharged
        ? t('trip.wait_not_charged_after', { defaultValue: 'Después la espera no se cobra' })
        : rate === null
          ? t('trip.wait_then_may_charge', { max, defaultValue: 'Después la espera se puede cobrar, hasta {{max}} min' })
          : t('trip.wait_then_charged', { max, defaultValue: 'Después se cobra cada minuto, hasta {{max}} min' })
      : notCharged
        ? t('trip.wait_not_charged', { defaultValue: 'La espera no se cobra' })
        : reading.capReached
          ? rate === null
            ? t('trip.wait_cap_reached_unknown', { max, defaultValue: 'Máximo alcanzado: no se cobran más de {{max}} min' })
            : t('trip.wait_cap_reached', { max, defaultValue: 'Máximo alcanzado: se cobran {{max}} min' })
          : rate === null
            ? t('trip.wait_may_charge', { max, defaultValue: 'La espera se puede cobrar, hasta {{max}} min' })
            : t('trip.wait_charged_each', { max, defaultValue: 'Se cobra cada minuto, hasta {{max}} min' });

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
        numberOfLines={1}
        style={{ color: midnightEmber.map.text.secondary, marginTop: 2 }}
      >
        {rule}
      </Text>
    </View>
  );
}
