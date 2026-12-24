'use client';

// "Sube tu oferta" (TG-34, 00708), the web side of the rider app's FareRaiseCard.

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { AppError, fareRaiseService, serverNowMs } from '@tricigo/api';
import { fareRaiseCardState, fareRaiseEligible, fareRaiseOptions, formatCUP, riderExpectedFareCup, searchStartedAtMs, type FareRaiseConfig } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';

interface Props {
  ride: Ride;
  onRaised: () => void;
}

const KNOWN_ERRORS = new Set(['fare_changed', 'rider_balance_too_low', 'too_soon']);

export function FareRaiseCard({ ride, onRaised }: Props) {
  const { t } = useTranslation('web');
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

  if (!config) return null;
  const raisePct = ride.fare_raise_pct ?? 0;
  const raiseCup = ride.fare_raise_cup ?? 0;
  const state = fareRaiseCardState({
    enabled: config.enabled,
    status: ride.status,
    hasDriver: !!ride.driver_id,
    eligible: fareRaiseEligible(ride),
    startedAtMs: searchStartedAtMs(ride) ?? Number.NaN,
    raisedAtMs: ride.fare_raised_at ? Date.parse(ride.fare_raised_at) : null,
    raisePct,
    nowMs: now,
  }, config);
  if (state === 'hidden') return null;
  const options = fareRaiseOptions({ fareCup: ride.estimated_fare_cup, raisePct, raiseCup }, config);
  // What the rider pays: the server raises the fare before the discount and leaves the discount as it was (TG-36).
  const pays = (fareCup: number) => formatCUP(riderExpectedFareCup({ ...ride, estimated_fare_cup: fareCup }));

  const onRaise = async (stepPct: number) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fareRaiseService.raise(ride.id, stepPct, ride.estimated_fare_cup);
      setNotice(t('track.fare_raise_done', { price: pays(res.fareCup) }));
      onRaised();
    } catch (err) {
      const code = err instanceof AppError ? err.code : '';
      if (code === 'not_searching') return;
      if (code === 'fare_changed') onRaised();
      setNotice(t(KNOWN_ERRORS.has(code) ? `track.fare_raise_error_${code}` : 'track.fare_raise_error_generic'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="track-card" style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem',
      border: '1px solid var(--primary, #FF4D00)', background: 'rgba(255,77,0,0.08)' }}>
      <span style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>{t('track.fare_raise_title')}</span>
      {state === 'maxed' ? (
        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('track.fare_raise_maxed', { pct: raisePct })}</span>
      ) : (
        <>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
            {t('track.fare_raise_body')} {t('track.fare_raise_keep', { price: pays(ride.estimated_fare_cup) })}
          </span>
          {state === 'options' && options.map((o) => (
            <button key={o.stepPct} type="button" className="track-action-btn" disabled={busy} onClick={() => void onRaise(o.stepPct)}>
              {t('track.fare_raise_option', { pct: o.stepPct, price: pays(o.newFareCup) })}
            </button>
          ))}
        </>
      )}
      <span role="status" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{notice}</span>
    </div>
  );
}
