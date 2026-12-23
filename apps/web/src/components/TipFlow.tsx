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
import { useState } from 'react';
import { getSupabaseClient, rideService } from '@tricigo/api';
import { formatTRC, TIP_PERCENT_OPTIONS, tipAmountForPercent } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { FormButton, FormField, FormMessage } from './FormField';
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
  const [error, setError] = useState<'amount' | 'failed' | 'unknown' | null>(null);
  const [success, setSuccess] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customValue, setCustomValue] = useState('');

  const showPctChips = fareCup > 0;
  const customAmount = parseInt(customValue || '0', 10) || 0;

  const oneAtATime = useOneAtATime();
  const thank = () => {
    setSuccess(true);
    // Give the user a beat to see the "Gracias" badge before the
    // parent refetches and unmounts us.
    setTimeout(() => onTipSubmitted?.(), 1200);
  };
  // `add_tip` adds to the tip the ride already has, and its answer can be lost after the money moved:
  // another tap would charge it twice. So a tip can be sent again only once the ride says it has none.
  const checkSent = async () => {
    try {
      if (await tipOnRide(rideId) > 0) thank();
      else setError('failed');
    } catch (err) {
      console.error('[TipFlow] the tip could not be read back:', err);
      setError('unknown');
    }
  };
  const check = () => oneAtATime(async () => {
    setSending(true);
    await checkSent();
    setSending(false);
  });
  const submit = (amount: number) => oneAtATime(async () => {
    if (amount <= 0 || amount > MAX_TIP_AMOUNT) {
      setError('amount');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await rideService.addTip(rideId, userId, amount);
      thank();
    } catch (err) {
      // What the server says is for the log, in English and about its tables.
      console.error('[TipFlow] add_tip failed:', err);
      await checkSent();
    } finally {
      setSending(false);
    }
  });

  if (success) {
    return <div className="tip-flow"><h2 role="status">{t('ride.thanks_tip', { defaultValue: 'Gracias por tu propina' })}</h2></div>;
  }

  if (error === 'unknown') {
    return (
      <section className="tip-flow">
        <h2>{t('ride.tip_title', { defaultValue: '¿Quieres dejar propina?' })}</h2>
        <FormMessage tone="error">{t('ride.tip_unknown')}</FormMessage>
        <FormButton variant="secondary" style={{ marginTop: '0.75rem' }} disabled={sending} busy={sending} onClick={check}>{t('ride.tip_check')}</FormButton>
      </section>
    );
  }

  const showCustom = customOpen || !showPctChips;
  return (
    <section className="tip-flow">
      <h2>{t('ride.tip_title', { defaultValue: '¿Quieres dejar propina?' })}</h2>
      <p>{t('ride.tip_subtitle', { defaultValue: 'El 100% va para tu conductor' })}</p>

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
        <FormButton variant="secondary" disabled={sending} onClick={() => { setCustomOpen(true); setError(null); }}>
          {t('ride.tip_custom', { defaultValue: 'Otro monto' })}
        </FormButton>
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

      {error === 'failed' && <FormMessage tone="error">{t('ride.tip_failed', { defaultValue: 'No se pudo enviar la propina. Intenta de nuevo.' })}</FormMessage>}
    </section>
  );
}
