/**
 * WaitTimer — Midnight Ember edition (PR-B).
 *
 * Renders the elapsed wait time once the driver has marked "arrived at
 * pickup". The first `freeMinutes` are free; after that the wait is charged.
 *
 * TG-108:
 *   - The count runs on the server's clock (serverNowMs). driver_arrived_at is a server time and
 *     the server charges the wait with its own clock; a phone running two minutes ahead showed
 *     "Esperando 02:12" the moment the counter appeared.
 *   - The box shows as soon as the step is arrived_at_pickup. The answer to "Llegué" carries the
 *     status but not driver_arrived_at, which comes with the next read of the trip: until then the
 *     box says the arrival time is on its way instead of showing nothing.
 *   - "Gratis (3 min)" said neither that 3 minutes were left nor what came after: it now says the
 *     free time left (m:ss) and that every minute after it is charged. The app has no wait price,
 *     so it does not show one.
 *
 * v2 tokenization:
 *   - Container bg follows `state.success` / `state.danger` family.
 *   - Border consumes `midnightEmber.map.line.hairline`.
 *   - Numeric counter font uses `midnightEmber.text.dataLg`.
 */
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { serverNowMs } from '@tricigo/api/serverClock';
import { waitReading } from '@/utils/waitReading';

interface WaitTimerProps {
  /** rides.driver_arrived_at, or null until the trip row that carries it arrives. */
  arrivedAt: string | null | undefined;
  freeMinutes: number;
}

export function WaitTimer({ arrivedAt, freeMinutes }: WaitTimerProps) {
  const { t } = useTranslation('driver');
  const [now, setNow] = useState(() => serverNowMs());

  useEffect(() => {
    setNow(serverNowMs());
    const interval = setInterval(() => setNow(serverNowMs()), 1000);
    return () => clearInterval(interval);
  }, [arrivedAt]);

  const reading = waitReading(arrivedAt, freeMinutes, now);
  const isFree = reading.kind !== 'charging';

  // 12% alpha on the family color is enough to read as a tinted card on
  // the dark map surface without competing with the timer numbers.
  const containerBg = isFree
    ? `${midnightEmber.state.success}1F` // ~12%
    : `${midnightEmber.state.danger}1F`;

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
      {reading.kind === 'pending' ? (
        <Text variant="caption" style={{ color: midnightEmber.map.text.secondary, marginTop: 4 }}>
          {t('trip.wait_starting', { defaultValue: 'Confirmando la hora de llegada…' })}
        </Text>
      ) : (
        <>
          <Text
            style={{
              ...midnightEmber.text.dataLg,
              color: midnightEmber.map.text.primary,
            }}
          >
            {reading.elapsed}
          </Text>
          {reading.kind === 'free' ? (
            <>
              <Text variant="caption" style={{ color: midnightEmber.state.success, marginTop: 4, fontWeight: '600' }}>
                {t('trip.wait_free_left', { time: reading.freeLeft, defaultValue: 'Espera gratis: quedan {{time}}' })}
              </Text>
              <Text variant="caption" style={{ color: midnightEmber.map.text.secondary, marginTop: 2 }}>
                {t('trip.wait_then_charged', { defaultValue: 'Después se cobra cada minuto de espera' })}
              </Text>
            </>
          ) : (
            <Text
              variant="caption"
              style={{
                color: midnightEmber.state.danger,
                marginTop: 4,
                fontWeight: '600',
              }}
            >
              {/* Time past the free minutes, not an amount: the server also caps what it charges. */}
              {t('trip.wait_past_free', {
                count: reading.pastFreeMinutes,
                defaultValue: 'Pasado el tiempo gratis: {{count}} min',
              })}
            </Text>
          )}
        </>
      )}
    </View>
  );
}
