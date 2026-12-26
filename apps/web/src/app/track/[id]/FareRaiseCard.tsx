'use client';

// "Sube tu oferta" (TG-34, 00708), the web side of the rider app's FareRaiseCard.

import { useEffect, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { AppError, fareRaiseService, getSupabaseClient, serverNowMs } from '@tricigo/api';
import { fareRaiseCardState, fareRaiseEligible, fareRaiseOptions, formatCUP, riderExpectedFareCup, searchStartedAtMs, type FareRaiseConfig } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import { TrackNotice } from '../TrackNotice';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { serverRefused } from '@/lib/serverVerdict';

interface Props {
  ride: Ride;
  onRaised: () => void;
}

/** How long a raise whose answer was lost is waited for: our requests give up at 30 s. Then the ride is asked. */
const LOST_MS = 45_000;
const ASK_AGAIN_MS = 5_000;

/** The raise the ride has now. It throws when it cannot be read. */
async function raiseOnRide(rideId: string): Promise<number> {
  const { data, error } = await getSupabaseClient().from('rides').select('fare_raise_cup').eq('id', rideId).single();
  if (error) throw error;
  return Number(data.fare_raise_cup) || 0;
}

const KNOWN_ERRORS = new Set(['fare_changed', 'rider_balance_too_low', 'too_soon']);

export function FareRaiseCard({ ride, onRaised }: Props) {
  const { t } = useTranslation('web');
  const [config, setConfig] = useState<(FareRaiseConfig & { enabled: boolean }) | null>(null);
  const [now, setNow] = useState(() => serverNowMs());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // A raise went out and its answer was lost: the raise the ride had then. Sent again, it could raise
  // twice, so the options wait until the ride says how it ended.
  // `checked`: it had not gone through when it was asked. It is still watched, in case it was only late.
  const [lost, setLost] = useState<{ raiseCup: number; at: number; checked?: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    void fareRaiseService.getConfig().then((c) => alive && setConfig(c));
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNowMs()), 1_000);
    return () => clearInterval(id);
  }, []);

  const oneAtATime = useOneAtATime();
  const raisePct = ride.fare_raise_pct ?? 0;
  const raiseCup = ride.fare_raise_cup ?? 0;
  // What the rider pays: the server raises the fare before the discount and leaves the discount as it was (TG-36).
  const pays = (fareCup: number) => formatCUP(riderExpectedFareCup({ ...ride, estimated_fare_cup: fareCup }));
  useEffect(() => {
    if (!lost || raiseCup <= lost.raiseCup) return;
    setNotice(t('track.fare_raise_done', { price: pays(ride.estimated_fare_cup) }));
    setLost(null);
  }, [lost, raiseCup]); // eslint-disable-line react-hooks/exhaustive-deps -- the texts of that moment
  // Only an answer says that it did not go through. The time alone does not: what lost the answer of the
  // raise loses the reads of the ride too, and offered again it could raise twice.
  const due = !!lost && !lost.checked && now - lost.at > LOST_MS;
  useEffect(() => {
    if (!due || !lost) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const onRide = await raiseOnRide(ride.id).catch(() => null);
      if (!alive) return;
      if (onRide !== null && onRide <= lost.raiseCup) {
        setNotice(t('track.fare_raise_error_generic'));
        setLost({ ...lost, checked: true });
        return;
      }
      // Raised: the page reads the ride, and says so above.
      if (onRide !== null) onRaised();
      timer = setTimeout(ask, ASK_AGAIN_MS);
    };
    void ask();
    return () => { alive = false; clearTimeout(timer); };
  }, [due]); // eslint-disable-line react-hooks/exhaustive-deps -- one run for each lost raise
  if (!config) return null;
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

  const onRaise = (stepPct: number) => oneAtATime(async () => {
    setBusy(true);
    setNotice(null);
    setLost(null);
    try {
      const res = await fareRaiseService.raise(ride.id, stepPct, ride.estimated_fare_cup);
      setNotice(t('track.fare_raise_done', { price: pays(res.fareCup) }));
      onRaised();
    } catch (err) {
      const code = err instanceof AppError ? err.code : '';
      if (code === 'not_searching') return;
      if (!serverRefused(err)) {
        setLost({ raiseCup, at: serverNowMs() });
        setNotice(t('track.fare_raise_unknown'));
        onRaised();
        return;
      }
      if (code === 'fare_changed') onRaised();
      setNotice(t(KNOWN_ERRORS.has(code) ? `track.fare_raise_error_${code}` : 'track.fare_raise_error_generic'));
    } finally {
      setBusy(false);
    }
  });

  return (
    <TrackNotice
      title={t('track.fare_raise_title')}
      actions={state === 'options' && options.map((o) => (
        <button key={o.stepPct} type="button" className="track-btn" style={{ flexBasis: '100%' }} disabled={busy || (!!lost && !lost.checked)} onClick={() => void onRaise(o.stepPct)}>
          {t('track.fare_raise_option', { pct: o.stepPct, price: pays(o.newFareCup) })}
        </button>
      ))}
    >
      <p>
        {state === 'maxed' ? t('track.fare_raise_maxed', { pct: raisePct })
          : <>{t('track.fare_raise_body')} {t('track.fare_raise_keep', { price: pays(ride.estimated_fare_cup) })}</>}
      </p>
      {/* Always in the page, so the answer is read out. */}
      <p role="status" className={notice ? 'track-notice-answer' : 'sr-only'}>{notice}</p>
    </TrackNotice>
  );
}
