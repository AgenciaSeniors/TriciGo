import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { AppError, fareRaiseService, serverNowMs } from '@tricigo/api';
import {
  fareRaiseCardState,
  fareRaiseEligible,
  fareRaiseOptions,
  formatRideAmount,
  type FareRaiseConfig,
  riderExpectedFareCup,
  searchStartedAtMs,
} from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

interface FareRaiseCardProps {
  ride: Ride;
  /** Re-reads the ride so the new price shows at once, not at the next 3 s poll. */
  onRaised: () => void;
  /** The card came up. Once each time it does, not when its options, price or notice change. */
  onShown?: () => void;
  /** The card has just changed its place: a tap now was meant for what was there before. */
  justMoved?: () => boolean;
}

const KNOWN_ERRORS = new Set(['fare_changed', 'rider_balance_too_low', 'too_soon']);

/**
 * "Sube tu oferta" (TG-34, 00708). From 45 s of searching, the rider raises the fare by a step;
 * every driver who had the offer gets it again at the new price.
 */
export function FareRaiseCard({ ride, onRaised, onShown, justMoved }: FareRaiseCardProps) {
  const { t } = useTranslation('rider');
  const [config, setConfig] = useState<(FareRaiseConfig & { enabled: boolean }) | null>(null);
  const [now, setNow] = useState(() => serverNowMs());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fareRaiseService.getConfig().then((c) => alive && setConfig(c));
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(serverNowMs()), 1_000);
    return () => clearInterval(id);
  }, []);

  const raisePct = ride.fare_raise_pct ?? 0;
  const raiseCup = ride.fare_raise_cup ?? 0;
  const state = !config ? 'hidden' : fareRaiseCardState(
    {
      enabled: config.enabled,
      status: ride.status,
      hasDriver: !!ride.driver_id,
      eligible: fareRaiseEligible(ride),
      startedAtMs: searchStartedAtMs(ride) ?? Number.NaN,
      raisedAtMs: ride.fare_raised_at ? Date.parse(ride.fare_raised_at) : null,
      raisePct,
      nowMs: now,
    },
    config,
  );
  const shown = state !== 'hidden';
  const onShownRef = useRef(onShown);
  onShownRef.current = onShown;
  useEffect(() => {
    if (shown) onShownRef.current?.();
  }, [shown]);
  if (!config || !shown) return null;

  const options = fareRaiseOptions({ fareCup: ride.estimated_fare_cup, raisePct, raiseCup }, config);
  // What the rider pays: the server raises the fare before the discount and leaves the discount as it was (TG-36).
  // In the ride's unit, as the price on this same screen (TG-102).
  const pays = (fareCup: number) => formatRideAmount(ride, riderExpectedFareCup({ ...ride, estimated_fare_cup: fareCup }));

  const onRaise = async (stepPct: number) => {
    if (justMoved?.()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fareRaiseService.raise(ride.id, stepPct, ride.estimated_fare_cup);
      setNotice(t('home.fare_raise_done', { price: pays(res.fareCup) }));
      onRaised();
    } catch (err) {
      const code = err instanceof AppError ? err.code : '';
      if (code === 'not_searching') return; // a driver took it: the ride poll moves the screen on
      if (code === 'fare_changed') onRaised();
      setNotice(t(KNOWN_ERRORS.has(code) ? `home.fare_raise_error_${code}` : 'home.fare_raise_error_generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="w-full px-8 mb-4">
      <View className="rounded-2xl border border-primary-500 bg-primary-500/[0.08] p-4">
        <Text variant="body" className="font-bold mb-1">{t('home.fare_raise_title')}</Text>
        {state === 'maxed' ? (
          <Text variant="bodySmall" color="secondary">{t('home.fare_raise_maxed', { pct: raisePct })}</Text>
        ) : (
          <>
            <Text variant="bodySmall" color="secondary" className="mb-3">
              {t('home.fare_raise_body')} {t('home.fare_raise_keep', { price: pays(ride.estimated_fare_cup) })}
            </Text>
            {state === 'options' && (
              <View className="gap-2">
                {options.map((o) => (
                  <Button
                    key={o.stepPct}
                    title={t('home.fare_raise_option', { pct: o.stepPct, price: pays(o.newFareCup) })}
                    variant="secondary"
                    size="md"
                    fullWidth
                    disabled={busy}
                    onPress={() => void onRaise(o.stepPct)}
                  />
                ))}
              </View>
            )}
          </>
        )}
        {notice && (
          <Text variant="caption" color="secondary" className="mt-3 text-center" accessibilityLiveRegion="polite">{notice}</Text>
        )}
      </View>
    </View>
  );
}
