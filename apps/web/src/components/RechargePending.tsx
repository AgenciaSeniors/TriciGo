'use client';

// ============================================================
// Under a recharge that has no result yet (TG-133): how to reach support with
// the payment's reference, and a button to ask NETOPIA about it now.
//
// None of the recharge pages offers to pay again while the first payment can
// still be charged. The button does not either: it asks, and the page offers it
// only if NETOPIA says that the payment ended (useRechargeResult).
//
// After a decline the button is there only when the server may close the payment
// at NETOPIA (netopia_close_enabled). Without that, a decline never ends by itself.
// ============================================================

import { useEffect, useRef, useState } from 'react';
import { paymentService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { waMeLink } from '@tricigo/utils';
import type { RechargeStatus } from '@/hooks/useRechargeResult';
import { useSupportPhone } from '@/lib/useSupportPhone';

/** The server takes one question about a payment every 20 seconds. */
const AGAIN_MS = 20_000;
const SUPPORT_EMAIL = 'soporte@tricigo.com';

export function RechargePending({ intentId, recharge }: { intentId: string; recharge: RechargeStatus }) {
  const { t } = useTranslation('web');
  const { phone } = useSupportPhone();
  const declined = recharge.result === 'confirming';
  const [canClose, setCanClose] = useState(false);
  const [state, setState] = useState<'idle' | 'checking' | 'open' | 'unavailable' | 'unknown'>('idle');
  const [resting, setResting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (!declined) return;
    let current = true;
    void paymentService.canCloseDeclinedRecharge().then((v) => { if (current) setCanClose(v); });
    return () => { current = false; };
  }, [declined]);

  const ask = async () => {
    if (state === 'checking' || resting) return;
    setState('checking');
    setResting(true);
    const answer = await recharge.check();
    if (!mounted.current) return;
    // 'unknown': the server has no NETOPIA payment with this id (a Stripe one): NETOPIA cannot say it is open.
    setState(answer === 'unavailable' || answer === 'unknown' ? answer : 'open');
    timer.current = setTimeout(() => setResting(false), AGAIN_MS);
  };

  // Enough for support to find the payment. The whole id opens its result page.
  const reference = intentId.slice(0, 8).toUpperCase();
  const message = t('recharge_check.support_message', { reference });
  const whatsApp = waMeLink(phone, message);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', width: '100%', maxWidth: 460, margin: '0 auto', textAlign: 'center' }}>
      {(!declined || canClose) && (
        <button
          type="button"
          className="btn-base btn-secondary-outline"
          style={{ width: '100%', minHeight: 48 }}
          disabled={state === 'checking' || resting}
          onClick={() => { void ask(); }}
        >
          {t(state === 'checking' ? 'recharge_check.checking' : declined ? 'recharge_check.retry' : 'recharge_check.left')}
        </button>
      )}
      {(state === 'open' || state === 'unavailable' || state === 'unknown') && (
        <p role="status" style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5, color: 'var(--text-secondary)' }}>
          {t(state === 'open' ? 'recharge_check.still_open' : state === 'unknown' ? 'recharge_check.cannot_check' : 'recharge_check.unavailable')}
        </p>
      )}
      <p style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5, color: 'var(--text-secondary)' }}>
        {t('recharge_check.reference', { reference })}{' '}
        <a
          href={whatsApp ?? `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(message)}`}
          {...(whatsApp ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          style={{ color: 'var(--primary-text)', fontWeight: 600 }}
        >
          {t('recharge_check.support')}
        </a>
      </p>
    </div>
  );
}
