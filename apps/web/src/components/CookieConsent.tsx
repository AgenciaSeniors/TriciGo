/**
 * The cookie banner of tricigo.com, and what runs once the visitor answers it
 * (TG-16).
 *
 * Without an answer, or with "Solo esenciales", PostHog is never loaded: the
 * site keeps only what it needs to work (lib/cookieConsent.ts). With "Aceptar",
 * lib/webAnalytics.ts loads it, and this component:
 *   - ties the visit to the account when the visitor is signed in, and forgets
 *     it on sign out (identifyUser / resetAnalytics, the same calls as the apps);
 *   - records each page visited ($pageview);
 *   - records the clicks on the App Store and Google Play links, the step from
 *     the web to the app (store_link_clicked).
 * The choice can be changed on /cookies (CookieChoiceButton), which clears it
 * and brings the banner back, in this tab and in the others. When the browser
 * does not let us save the answer, the banner says so and PostHog stays off.
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n';
import { identifyUser, resetAnalytics, trackEvent } from '@tricigo/utils/analytics';
import { realEmail } from '@tricigo/utils/validation';
import { useAuth } from '@/app/providers';
import { analyticsGrant, onConsentChange, readConsent, writeConsent, type ConsentChoice } from '@/lib/cookieConsent';
import { startWebAnalytics, stopWebAnalytics } from '@/lib/webAnalytics';

/** The store a link points at, and which app, or null when it is not a store link. */
export function storeLinkTarget(href: string): { store: 'google_play' | 'app_store'; app: 'client' | 'driver' } | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.hostname === 'play.google.com' && url.pathname.startsWith('/store/apps/details')) {
    const id = url.searchParams.get('id');
    if (id === 'app.tricigo.client') return { store: 'google_play', app: 'client' };
    if (id === 'app.tricigo.driver') return { store: 'google_play', app: 'driver' };
    return null;
  }
  if (url.hostname === 'apps.apple.com') {
    if (/\/id6785157005\b/.test(url.pathname)) return { store: 'app_store', app: 'client' };
    if (/\/id6785157051\b/.test(url.pathname)) return { store: 'app_store', app: 'driver' };
  }
  return null;
}

export function CookieConsent() {
  const { t } = useTranslation('web');
  const { user, isLoading } = useAuth();
  const pathname = usePathname();
  // 'hidden' until mounted: the server and the first client render show no
  // banner, so the HTML is the same for everyone and crawlers see no banner.
  const [view, setView] = useState<'hidden' | 'ask' | 'not_saved'>('hidden');
  // Which start of PostHog is on, 0 when it is off. What may be sent is not
  // decided with it: every event asks the stored answer (lib/webAnalytics.ts).
  const [running, setRunning] = useState(0);
  const starts = useRef(0);
  const identified = useRef<string | null>(null);

  // Applies the stored answer: now, and each time it changes in any tab.
  useEffect(() => {
    let mounted = true;
    const apply = () => {
      const mine = ++starts.current;
      identified.current = null;
      setRunning(0);
      setView(readConsent() === null ? 'ask' : 'hidden');
      if (!analyticsGrant()) {
        stopWebAnalytics();
        return;
      }
      void startWebAnalytics().then((on) => {
        if (on && mounted && mine === starts.current) setRunning(mine);
      });
    };
    apply();
    const stopListening = onConsentChange(apply);
    return () => {
      mounted = false;
      stopListening();
    };
  }, []);

  const answer = (choice: ConsentChoice) => {
    if (!writeConsent(choice)) setView('not_saved');
  };

  // The signed-in account, like the apps do on sign in and sign out.
  useEffect(() => {
    if (!running || isLoading) return;
    if (user && identified.current !== user.id) {
      identified.current = user.id;
      identifyUser(user.id, { email: realEmail(user.email) ?? undefined });
    } else if (!user && identified.current) {
      identified.current = null;
      resetAnalytics();
    }
  }, [running, isLoading, user]);

  // The page the visitor is on, and each one they go to.
  useEffect(() => {
    if (running) trackEvent('$pageview');
  }, [running, pathname]);

  // Clicks on the store links, wherever they are on the site.
  useEffect(() => {
    if (!running) return;
    const onClick = (e: MouseEvent) => {
      const anchor = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      const target = anchor ? storeLinkTarget(anchor.href) : null;
      if (target) trackEvent('store_link_clicked', { ...target, path: window.location.pathname });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [running]);

  if (view === 'hidden') return null;

  return (
    <section
      role="region"
      aria-label={t('cookie_consent.label')}
      style={{
        position: 'fixed',
        left: 16,
        right: 16,
        bottom: 16,
        zIndex: 9000,
        maxWidth: 560,
        margin: '0 auto',
        padding: '1rem 1.1rem',
        background: 'var(--bg-card)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border)',
        borderRadius: '0.9rem',
        boxShadow: 'var(--shadow-elevated)',
      }}
    >
      <h2 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.35rem' }}>{t('cookie_consent.title')}</h2>
      <p style={{ fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0 0 0.85rem' }}>
        {t(view === 'ask' ? 'cookie_consent.body' : 'cookie_consent.not_saved')}{' '}
        <Link href="/cookies" style={{ color: 'var(--primary)', fontWeight: 600 }}>
          {t('cookie_consent.more')}
        </Link>
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end' }}>
        {view === 'ask' ? (
          <>
            <button
              type="button"
              onClick={() => answer('essential')}
              style={{
                padding: '0.6rem 1rem',
                borderRadius: '0.6rem',
                border: '1px solid var(--border)',
                background: 'transparent',
                color: 'var(--text-primary)',
                fontSize: '0.85rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {t('cookie_consent.essential_only')}
            </button>
            <button
              type="button"
              onClick={() => answer('all')}
              style={{
                padding: '0.6rem 1.1rem',
                borderRadius: '0.6rem',
                border: 'none',
                background: 'var(--primary)',
                color: '#fff',
                fontSize: '0.85rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {t('cookie_consent.accept')}
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setView('hidden')}
            style={{
              padding: '0.6rem 1.1rem',
              borderRadius: '0.6rem',
              border: 'none',
              background: 'var(--primary)',
              color: '#fff',
              fontSize: '0.85rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {t('cookie_consent.not_saved_close')}
          </button>
        )}
      </div>
    </section>
  );
}
