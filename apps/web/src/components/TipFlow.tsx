'use client';

/**
 * TipFlow — post-ride tip UI for the web client (parity with mobile
 * `apps/client/src/components/RideCompleteView.tsx`).
 *
 * Renders percentage presets (10/15/20%) computed off the ride fare —
 * each chip shows the resulting TRC amount — plus an "Otro monto"
 * field with a live formatted preview. Calls `giveTip`, which the app
 * uses too, with the amount in WHOLE TRC (1 TRC = 1 CUP), the unit the
 * ledger stores and the `add_tip` RPC expects. (The old version
 * multiplied the custom value by 100 — a leftover from the retired
 * TRC-cents model — which charged 100× what the user typed.)
 *
 * Visibility constraints (decided by the parent — pass `visible` only
 * when they're all true):
 *   - ride.status === 'completed'
 *   - ride.payment_method !== 'cash' (cash tips happen offline, in person)
 *   - !ride.tip_amount (don't re-prompt if the user already tipped)
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { browserTipKeeper, checkTip, giveTip, type TipOutcome } from '@tricigo/api';
import { formatTRC, TIP_PERCENT_OPTIONS, tipAmountForPercent } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { FormButton, FormField, FormMessage } from './FormField';
import { Button } from './ui/Button';
import './tip-flow.css';

// Mirror of `MAX_TIP_AMOUNT` in packages/utils/src/ride-config.ts (whole TRC).
const MAX_TIP_AMOUNT = 100_000;
/** How often it looks again while nobody knows how the tip ended, or the page has not read it yet. */
const RECHECK_MS = 15_000;

export interface TipFlowProps {
  rideId: string;
  userId: string;
  /** Ride fare in CUP (= TRC, 1:1) used to compute the % presets. */
  fareCup: number;
  /** Called once the tip is submitted successfully so the parent can
   *  refetch the ride (so `tip_amount` updates and this component
   *  unmounts via its visibility predicate). */
  onTipSubmitted?: () => void;
}

export function TipFlow({ rideId, userId, fareCup, onTipSubmitted }: TipFlowProps) {
  const { t } = useTranslation('web');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<'amount' | 'balance' | 'failed' | 'storage' | 'again' | 'offline' | null>(null);
  // Sent, and nobody knows how it ended: it is not offered again from here (giveTip.ts).
  const [unanswered, setUnanswered] = useState(() => browserTipKeeper.read(rideId) === 'sent');
  const [notYet, setNotYet] = useState(false);
  const [given, setGiven] = useState<{ from: number | null } | null>(() => (browserTipKeeper.read(rideId) === 'done' ? { from: null } : null));
  const [customOpen, setCustomOpen] = useState(false);
  const [customValue, setCustomValue] = useState('');

  const showPctChips = fareCup > 0;
  const customAmount = parseInt(customValue || '0', 10) || 0;

  const oneAtATime = useOneAtATime();
  const settle = (outcome: TipOutcome) => {
    if (outcome.kind === 'given') {
      const from = outcome.charged ? null : outcome.amount;
      setGiven({ from });
      // The parent reads the ride again, and with it the total and the receipt: this goes away then. The
      // one that was there from before needs more time to be read.
      setTimeout(() => onTipSubmitted?.(), from === null ? 1200 : 4000);
      return;
    }
    setUnanswered(outcome.kind === 'unknown');
    setError(outcome.kind === 'unknown' || outcome.kind === 'open' ? null : outcome.kind);
  };
  const run = (action: () => Promise<TipOutcome>, after?: (outcome: TipOutcome) => void) => oneAtATime(async () => {
    setSending(true);
    setError(null);
    try {
      const outcome = await action();
      settle(outcome);
      after?.(outcome);
    } finally {
      setSending(false);
    }
  });
  const check = () => run(() => checkTip(rideId, browserTipKeeper), (outcome) => {
    if (outcome.kind !== 'unknown') return;
    setNotYet(outcome.read);
    if (!outcome.read) setError('offline');
  });
  // Back on the page after closing it: maybe the ride has it already.
  useEffect(() => {
    if (!unanswered) return;
    let alive = true;
    void checkTip(rideId, browserTipKeeper).then((outcome) => { if (alive) settle(outcome); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the ride it opens with
  }, []);
  // It can land later, or the connection can come back. With the tip given, the parent takes this away once
  // it reads it: while this is here, its read failed.
  const waits = unanswered || error === 'again';
  useEffect(() => {
    if (!given && !waits) return;
    let alive = true;
    const timer = setInterval(() => {
      if (given) onTipSubmitted?.();
      else void checkTip(rideId, browserTipKeeper).then((outcome) => {
        if (alive && (outcome.kind === 'given' || (unanswered && outcome.kind !== 'unknown'))) settle(outcome);
      });
    }, RECHECK_MS);
    return () => { alive = false; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settle and the parent's function are new on every render
  }, [given, waits, unanswered]);
  const submit = (amount: number) => {
    if (amount <= 0 || amount > MAX_TIP_AMOUNT) {
      setError('amount');
      return;
    }
    void run(() => giveTip({ rideId, userId, amount }, browserTipKeeper));
  };

  if (given) {
    return (
      <div className="tip-flow" role="status">
        <h2>{given.from === null ? t('ride.thanks_tip', { defaultValue: 'Gracias por tu propina' }) : t('rider:ride.tip_already_sent')}</h2>
        {given.from !== null && <p>{t('rider:ride.tip_already_sent_detail', { amount: formatTRC(given.from) })}</p>}
      </div>
    );
  }

  if (unanswered) {
    return (
      <section className="tip-flow">
        <h2>{t('ride.tip_unknown_title')}</h2>
        <p role="status">{notYet ? t('ride.tip_not_yet') : t('ride.tip_unknown')}</p>
        <div className="tip-flow-check">
          <Button wide disabled={sending} busy={sending} onClick={check}>{t('ride.tip_check')}</Button>
          <Link href="/wallet">{t('ride.tip_see_wallet')}</Link>
        </div>
        {error === 'offline' && <FormMessage tone="error">{t('common:errors.network')}</FormMessage>}
      </section>
    );
  }

  const showCustom = customOpen || !showPctChips;
  return (
    <section className="tip-flow">
      <h2>{t('ride.tip_title', { defaultValue: '¿Quieres dejar propina?' })}</h2>
      <p>{t('ride.tip_subtitle', { defaultValue: 'El 100% va para el conductor' })}</p>

      {/* Each one says how much it is, not only the percentage. */}
      {showPctChips && (
        <div className="tip-flow-amounts">
          {TIP_PERCENT_OPTIONS.map((pct) => {
            const amount = tipAmountForPercent(fareCup, pct);
            return (
              <button key={pct} type="button" disabled={sending} onClick={() => submit(amount)}>
                <strong>{pct}%</strong>
                <span>{formatTRC(amount)}</span>
              </button>
            );
          })}
        </div>
      )}

      {!showCustom && (
        <Button wide disabled={sending} onClick={() => { setCustomOpen(true); setError(null); }}>
          {t('ride.tip_custom', { defaultValue: 'Otro monto' })}
        </Button>
      )}
      {showCustom && (
        <>
          <FormField
            id="tip-custom"
            label={t('ride.tip_custom_placeholder', { defaultValue: 'Escribe un monto en TriciCoin' })}
            hint={customAmount > 0 ? formatTRC(customAmount) : undefined}
            error={error === 'amount' ? t('ride.tip_amount_invalid', { defaultValue: 'El monto está fuera del rango permitido.' }) : null}
            style={{ marginBottom: '0.75rem' }}
          >
            {(control) => (
              <input
                {...control}
                className="input-base"
                type="text"
                inputMode="numeric"
                value={customValue}
                onChange={(e) => { setCustomValue(e.target.value.replace(/[^0-9]/g, '')); setError(null); }}
                disabled={sending}
              />
            )}
          </FormField>
          <FormButton disabled={sending || customAmount <= 0} busy={sending} onClick={() => submit(customAmount)}>
            {t('ride.tip_send', { defaultValue: 'Enviar' })}
          </FormButton>
        </>
      )}

      {error === 'storage' && <FormMessage tone="error">{t('ride.tip_no_storage')}</FormMessage>}
      {(error === 'balance' || error === 'again') && (
        <div className="tip-flow-check">
          <FormMessage tone="error">{error === 'again' ? t('rider:ride.tip_again') : t('ride.tip_balance')}</FormMessage>
          <Link href="/wallet">{t('ride.tip_see_wallet')}</Link>
        </div>
      )}
      {error === 'failed' && <FormMessage tone="error">{t('ride.tip_failed', { defaultValue: 'No se pudo enviar la propina. Intenta de nuevo.' })}</FormMessage>}
    </section>
  );
}
