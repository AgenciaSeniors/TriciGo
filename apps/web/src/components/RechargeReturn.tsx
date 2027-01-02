'use client';

// ============================================================
// Where a card payment started in the apps comes back to:
// https://tricigo.com/app/<client|driver>/wallet?intent=<id>.
//
// With the app installed, the phone usually opens it directly (universal link)
// and this page is never seen. When it is seen, it is often in a browser with
// no session. It reads the real result of the payment by its id
// (useRechargeResult) and says in process, credited or declined; it used
// to say "el saldo ya está acreditado" to everyone, also to whoever canceled or
// had the card declined (TG-133, D33).
//
// The only action is opening the app by its own scheme, which works even when
// the universal link is off. A browser wallet link used to send people to a
// second login (PR #145). A computer cannot open the app: it goes to /wallet.
// ============================================================

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { RechargePending } from '@/components/RechargePending';
import { useRechargeResult } from '@/hooks/useRechargeResult';

/** The driver app's name is translated (TriciGo Driver, TriciGo Motorista); TriciGo is the brand. */
const APPS = {
  client: { scheme: 'tricigo', nameKey: null },
  driver: { scheme: 'tricigo-driver', nameKey: 'common:profile.driver_app_name' },
} as const;

const ICONS = {
  none: { color: 'var(--primary-text)', paths: ['M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M10 18h4'] },
  processing: { color: '#d97706', paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'] },
  credited: { color: '#16a34a', paths: ['M20 6 9 17l-5-5'] },
  confirming: { color: '#d97706', paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'] },
  canceled: { color: '#d97706', paths: ['M18 6 6 18', 'M6 6l12 12'] },
  declined: { color: '#dc2626', paths: ['M18 6 6 18', 'M6 6l12 12'] },
  closed: { color: '#d97706', paths: ['M18 6 6 18', 'M6 6l12 12'] },
  unconfirmed: { color: '#d97706', paths: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 8v5', 'M12 16h.01'] },
  refunded: { color: '#d97706', paths: ['M9 14 4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'] },
} as const;

function isMobileUA(): boolean {
  return /android|iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function RechargeReturn({ app }: { app: keyof typeof APPS }) {
  const { t } = useTranslation('web');
  const router = useRouter();
  const intent = useSearchParams()?.get('intent') ?? '';
  const query = intent ? `?intent=${encodeURIComponent(intent)}` : '';

  // null until the platform is known, so the phone page does not flash on a computer.
  const [mobile, setMobile] = useState<boolean | null>(null);
  useEffect(() => {
    const m = isMobileUA();
    setMobile(m);
    if (!m) router.replace(`/wallet${query}`);
  }, [query, router]);

  const recharge = useRechargeResult(mobile ? intent : '');

  if (mobile === null) return <h1 className="sr-only">{t('recharge_return.page_title')}</h1>;

  // A visible link in case the navigation to /wallet is slow or blocked.
  if (!mobile) {
    return (
      <main className="page-main" style={{ justifyContent: 'center' }}>
        <h1 className="sr-only">{t('recharge_return.page_title')}</h1>
        <a href={`/wallet${query}`} className="btn-base btn-primary-solid" style={{ minHeight: 52, padding: '0 1.5rem', fontWeight: 700 }}>
          {t('recharge_return.go_wallet')}
        </a>
      </main>
    );
  }

  const { scheme, nameKey } = APPS[app];
  const name = nameKey ? t(nameKey) : 'TriciGo';
  const state = intent ? recharge.result : 'none';
  const icon = ICONS[state];

  return (
    <main className="page-main" style={{ justifyContent: 'center' }}>
      <div
        className="page-container"
        style={{ maxWidth: 420, padding: '2rem 1rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1.5rem' }}
      >
        <div style={{ fontSize: '1.5rem', fontWeight: 800, letterSpacing: '-0.01em', color: 'var(--text-primary)', display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
          <span>
            Trici<span style={{ color: 'var(--primary-text)' }}>Go</span>
          </span>
          {app === 'driver' && (
            <span style={{ fontSize: '0.6875rem', fontWeight: 700, padding: '0.15rem 0.45rem', borderRadius: 999, background: 'var(--primary-alpha-10)', color: 'var(--primary-text)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {t('recharge_return.driver_badge')}
            </span>
          )}
        </div>

        <div
          aria-hidden
          style={{ width: 88, height: 88, borderRadius: 24, border: `2px solid ${state === 'none' ? 'var(--primary)' : icon.color}`, color: icon.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {icon.paths.map((d) => <path key={d} d={d} />)}
          </svg>
        </div>

        {/* role=status: a screen reader hears the result when it arrives. */}
        <div role="status" style={{ textAlign: 'center', maxWidth: 360 }}>
          <h1 style={{ fontSize: 'clamp(1.5rem, 5vw, 1.875rem)', fontWeight: 800, lineHeight: 1.2, letterSpacing: '-0.02em', margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
            {t(`recharge_return.${state}_title`)}
          </h1>
          <p style={{ fontSize: '0.9375rem', lineHeight: 1.55, color: 'var(--text-secondary)', margin: 0 }}>
            {t(`recharge_return.${state}_body`)}
          </p>
          {state !== 'none' && state !== 'credited' && state !== 'refunded' && (
            <p style={{ fontSize: '0.875rem', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0.75rem 0 0' }}>
              {t(recharge.unprocessed ? 'recharge_check.not_started' : `recharge_return.${state}_help`)}
            </p>
          )}
        </div>

        {recharge.pending && <RechargePending intentId={intent} recharge={recharge} />}

        <a href={`${scheme}://wallet${query}`} className="btn-base btn-primary-solid" style={{ width: '100%', minHeight: 52, fontSize: '1rem', fontWeight: 700 }}>
          {t('recharge_return.open_app', { app: name })}
        </a>
        <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', textAlign: 'center', margin: 0, lineHeight: 1.4 }}>
          {t('recharge_return.open_app_help')}
        </p>
      </div>
    </main>
  );
}
