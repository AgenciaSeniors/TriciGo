/**
 * On /cookies: the visitor's current cookie choice and a button to change it
 * (TG-16). The button forgets the choice, which stops the analytics and brings
 * the banner back (components/CookieConsent.tsx).
 */
'use client';

import { useEffect, useState } from 'react';
import { CONSENT_EVENT, clearConsent, readConsent, type ConsentChoice } from '@/lib/cookieConsent';

const CURRENT: Record<ConsentChoice | 'none', string> = {
  all: 'Aceptaste las cookies de analítica.',
  essential: 'Elegiste solo las cookies esenciales.',
  none: 'Todavía no elegiste: solo usamos las esenciales.',
};

export function CookieChoiceButton() {
  // undefined until mounted, so the server HTML does not depend on the browser.
  const [choice, setChoice] = useState<ConsentChoice | null | undefined>(undefined);

  useEffect(() => {
    setChoice(readConsent());
    const onChange = (e: Event) => setChoice((e as CustomEvent<ConsentChoice | null>).detail ?? null);
    window.addEventListener(CONSENT_EVENT, onChange);
    return () => window.removeEventListener(CONSENT_EVENT, onChange);
  }, []);

  return (
    <div style={{ marginTop: '0.75rem' }}>
      {choice !== undefined && <p style={{ margin: '0 0 0.75rem' }}>{CURRENT[choice ?? 'none']}</p>}
      <button
        type="button"
        onClick={clearConsent}
        style={{
          padding: '0.6rem 1rem',
          borderRadius: '0.6rem',
          border: '1px solid var(--border)',
          background: 'transparent',
          color: 'var(--text-primary)',
          fontSize: '0.9rem',
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        Cambiar mi elección
      </button>
    </div>
  );
}
