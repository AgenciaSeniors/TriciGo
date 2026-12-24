'use client';

/**
 * TipFlow — post-ride tip UI for the web client (parity with mobile
 * `apps/client/src/components/RideCompleteView.tsx`).
 *
 * Renders percentage presets (10/15/20%) computed off the ride fare —
 * each chip shows the resulting TRC amount — plus an "Otro monto"
 * field with a live formatted preview. Calls
 * `rideService.addTip(rideId, userId, amount)` with the amount in
 * WHOLE TRC (1 TRC = 1 CUP), the unit the ledger stores and the
 * `add_tip` RPC expects. (The old version multiplied the custom value
 * by 100 — a leftover from the retired TRC-cents model — which charged
 * 100× what the user typed.)
 *
 * Visibility constraints (decided by the parent — pass `visible` only
 * when they're all true):
 *   - ride.status === 'completed'
 *   - ride.payment_method !== 'cash' (cash tips happen offline, in person)
 *   - !ride.tip_amount (don't re-prompt if the user already tipped)
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getSupabaseClient, rideService } from '@tricigo/api';
import { formatTRC, TIP_PERCENT_OPTIONS, tipAmountForPercent } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { type Turn, forgetTipSent, isTipDone, isTipUnanswered, rememberTipDone, rememberTipSent, sendInTurn } from '@/lib/tipAttempt';
import { serverRefused } from '@/lib/serverVerdict';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { FormButton, FormField, FormMessage } from './FormField';
import { Button } from './ui/Button';
import './tip-flow.css';

// Mirror of `MAX_TIP_AMOUNT` in packages/utils/src/ride-config.ts (whole TRC).
const MAX_TIP_AMOUNT = 100_000;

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

/** What the ride already has as a tip. It throws when it cannot be read. */
async function tipOnRide(rideId: string): Promise<number> {
  const { data, error } = await getSupabaseClient().from('rides').select('tip_amount').eq('id', rideId).single();
  if (error) throw error;
  return Number(data.tip_amount) || 0;
}

export function TipFlow({ rideId, userId, fareCup, onTipSubmitted }: TipFlowProps) {
  const { t } = useTranslation('web');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<'amount' | 'balance' | 'failed' | 'storage' | null>(null);
  // Sent, and nobody knows how it ended: it is never offered again from here (lib/tipAttempt.ts).
  const [unanswered, setUnanswered] = useState(() => isTipUnanswered(rideId));
  const [notYet, setNotYet] = useState(false);
  const [success, setSuccess] = useState(() => isTipDone(rideId));
  const [customOpen, setCustomOpen] = useState(false);
  const [customValue, setCustomValue] = useState('');

  const showPctChips = fareCup > 0;
  const customAmount = parseInt(customValue || '0', 10) || 0;

  const oneAtATime = useOneAtATime();
  const thank = () => {
    rememberTipDone(rideId);
    setSuccess(true);
    // Give the user a beat to see the "Gracias" badge before the
    // parent refetches and unmounts us.
    setTimeout(() => onTipSubmitted?.(), 1200);
  };
  /** A tip on the ride proves that it went out. None proves nothing: it may still be on its way. */
  const wentOut = async () => {
    const onRide = await tipOnRide(rideId).catch((err: unknown) => {
      console.error('[TipFlow] the tip could not be read back:', err);
      return 0;
    });
    // Or another tab was told so meanwhile.
    return onRide > 0 || isTipDone(rideId);
  };
  const check = () => oneAtATime(async () => {
    setSending(true);
    if (await wentOut()) thank();
    // Another tab sent it, and the server refused it there.
    else if (!isTipUnanswered(rideId)) setUnanswered(false);
    else setNotYet(true);
    setSending(false);
  });
  // Back on the page after closing it: maybe the ride has it already.
  useEffect(() => {
    if (!unanswered) return;
    let alive = true;
    void wentOut().then((out) => { if (alive && out) thank(); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the ride it opens with
  }, []);
  const submit = (amount: number) => oneAtATime(async () => {
    if (amount <= 0 || amount > MAX_TIP_AMOUNT) {
      setError('amount');
      return;
    }
    setSending(true);
    setError(null);
    try {
      if (!(await sendInTurn(rideId, (turn) => send(amount, turn)))) setError('failed');
    } finally {
      setSending(false);
    }
  });
  /** In the turn of this tab: nobody else sends a tip of this ride until it ends. */
  const send = async (amount: number, turn: () => Turn) => {
    try {
      // This page can be older than a tip given from another tab or from the app.
      let already: number;
      try {
        already = await tipOnRide(rideId);
      } catch (err) {
        console.error('[TipFlow] the ride could not be read before the tip:', err);
        setError('failed');
        return;
      }
      // What another tab did before. The mark goes right before the tip: a page closed while it read the
      // ride leaves none behind.
      if (already > 0 || isTipDone(rideId)) {
        thank();
        return;
      }
      if (isTipUnanswered(rideId)) {
        setUnanswered(true);
        return;
      }
      const whose = turn();
      if (whose === 'other') {
        setError('failed');
        return;
      }
      if (whose === 'unknown' || !rememberTipSent(rideId)) {
        setError('storage');
        return;
      }
      await rideService.addTip(rideId, userId, amount);
      thank();
    } catch (err) {
      // What the server says is for the log, in English and about its tables.
      console.error('[TipFlow] add_tip failed:', err);
      if (serverRefused(err)) {
        forgetTipSent(rideId);
        const { code, message = '' } = err as { code?: string; message?: string };
        if (code === 'TIP_NO_BALANCE' || /insufficient balance/i.test(message)) setError('balance');
        // Or it says no because the ride got its tip from the app while this one was on its way.
        else if (await wentOut()) thank();
        else setError('failed');
      } else if (await wentOut()) {
        thank();
      } else {
        setUnanswered(true);
      }
    }
  };

  if (success) {
    return <div className="tip-flow"><h2 role="status">{t('ride.thanks_tip', { defaultValue: 'Gracias por tu propina' })}</h2></div>;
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
      {error === 'balance' && (
        <div className="tip-flow-check">
          <FormMessage tone="error">{t('ride.tip_balance')}</FormMessage>
          <Link href="/wallet">{t('ride.tip_see_wallet')}</Link>
        </div>
      )}
      {error === 'failed' && <FormMessage tone="error">{t('ride.tip_failed', { defaultValue: 'No se pudo enviar la propina. Intenta de nuevo.' })}</FormMessage>}
    </section>
  );
}
