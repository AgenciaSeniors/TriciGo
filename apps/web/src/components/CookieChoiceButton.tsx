/**
 * On /cookies: the visitor's current cookie choice and a button to change it
 * (TG-16). The button forgets the choice, which stops the analytics and brings
 * the banner back (components/CookieConsent.tsx).
 */
'use client';

import { useEffect, useId, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { clearConsent, onConsentChange, readConsent, type ConsentChoice } from '@/lib/cookieConsent';

const CURRENT: Record<ConsentChoice | 'none', string> = {
  all: 'cookie_consent.current_all',
  essential: 'cookie_consent.current_essential',
  none: 'cookie_consent.current_none',
};

export function CookieChoiceButton() {
  const { t } = useTranslation('web');
  const statusId = useId();
  // undefined until mounted, so the server HTML does not depend on the browser.
  const [choice, setChoice] = useState<ConsentChoice | null | undefined>(undefined);
  const [notSaved, setNotSaved] = useState(false);

  useEffect(() => {
    setChoice(readConsent());
    return onConsentChange(() => {
      setChoice(readConsent());
      setNotSaved(false);
    });
  }, []);

  return (
    <div style={{ marginTop: '0.75rem' }}>
      {choice !== undefined && (
        <p id={statusId} role="status" style={{ margin: '0 0 0.75rem' }}>
          {t(notSaved ? 'cookie_consent.not_saved' : CURRENT[choice ?? 'none'])}
        </p>
      )}
      <button
        type="button"
        aria-describedby={choice === undefined ? undefined : statusId}
        onClick={() => setNotSaved(!clearConsent())}
        style={{
          minHeight: 44,
          padding: '0.6rem 1rem',
          borderRadius: '0.6rem',
          border: '1px solid var(--border)',
          background: 'transparent',
          color: 'var(--text-primary)',
          fontFamily: 'inherit',
          fontSize: '0.9rem',
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        {t('cookie_consent.change')}
      </button>
    </div>
  );
}
