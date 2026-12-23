/**
 * The cookie banner of tricigo.com, and what runs once the visitor answers it
 * (TG-16).
 *
 * Without an answer, or with "Solo esenciales", PostHog is never loaded: the
 * site keeps only what it needs to work (lib/cookieConsent.ts). With "Aceptar",
 * lib/webAnalytics.ts loads it, and this component:
 *   - ties the visit to the signed-in account, and to nobody without a session
 *     (setAnalyticsAccount). PostHog starts once the page knows which it is;
 *   - records every page the visitor opens ($pageview), the pages of the blog
 *     list among them;
 *   - records the clicks on the App Store and Google Play links, the step from
 *     the web to the app (store_link_clicked).
 * The choice can be changed on /cookies (CookieChoiceButton), which clears it
 * and brings the banner back, in this tab and in the others. When the browser
 * does not let us save the answer, the banner says so and PostHog stays off.
 *
 * The banner floats at the bottom of the window while it leaves room for the page.
 * If not, it is the last thing in the page (lib/floatingNotice.ts, TG-394).
 */
'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { trackEvent } from '@tricigo/utils/analytics';
import { realEmail } from '@tricigo/utils/validation';
import { useAuth } from '@/app/providers';
import { NOTICE_GAP, useFloatingNotice } from '@/lib/floatingNotice';
import { analyticsGrant, onConsentChange, readConsent, writeConsent, type ConsentChoice } from '@/lib/cookieConsent';
import { setAnalyticsAccount, startWebAnalytics, stopWebAnalytics } from '@/lib/webAnalytics';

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

/**
 * A $pageview for each page opened. On /blog the search and the page of the
 * list are in the query, so they count too. It is rendered only once PostHog
 * runs, never on the server: there useSearchParams would need a Suspense
 * boundary and would make every page dynamic.
 */
function PageViews() {
  const pathname = usePathname();
  const query = useSearchParams();
  const list = pathname === '/blog' ? JSON.stringify([query.get('q'), query.get('page')]) : '';
  useEffect(() => {
    trackEvent('$pageview');
  }, [pathname, list]);
  return null;
}

const banner: CSSProperties = {
  maxWidth: 560,
  padding: '1rem 1.1rem',
  background: 'var(--bg-card)',
  color: 'var(--text-primary)',
  border: '1px solid var(--border)',
  borderRadius: '0.9rem',
};

const floating: CSSProperties = {
  position: 'fixed',
  left: NOTICE_GAP,
  right: NOTICE_GAP,
  bottom: NOTICE_GAP,
  zIndex: 9000,
  margin: '0 auto',
  // A floating notice cannot be recovered by scrolling the page. Keep its gap above and below.
  maxHeight: `calc(100dvh - ${2 * NOTICE_GAP}px)`,
  overflowY: 'auto',
  boxShadow: 'var(--shadow-elevated)',
};

const inThePage: CSSProperties = {
  width: `calc(100% - ${2 * NOTICE_GAP}px)`,
  margin: `${NOTICE_GAP}px auto`,
};

const button: CSSProperties = {
  // The two answers fill the row, or one row each with enlarged text.
  flex: '1 1 auto',
  minHeight: 44,
  padding: '0.6rem 1.1rem',
  borderRadius: '0.6rem',
  border: 'none',
  background: 'var(--primary)',
  color: 'var(--on-primary)',
  fontFamily: 'inherit',
  fontSize: '0.85rem',
  fontWeight: 700,
  cursor: 'pointer',
};

const secondButton: CSSProperties = {
  ...button,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--text-primary)',
  fontWeight: 600,
};

export function CookieConsent() {
  const { t } = useTranslation('web');
  const { user, isLoading } = useAuth();
  // 'hidden' until mounted: the server and the first client render show no
  // banner, so the HTML is the same for everyone and crawlers see no banner.
  const [view, setView] = useState<'hidden' | 'ask' | 'not_saved'>('hidden');
  // Goes up each time the stored answer is applied: on load and on every change in any tab.
  const [answers, setAnswers] = useState(0);
  // Which of them PostHog is on for, 0 when it is off. What may be sent is not
  // decided with it: every event asks the stored answer (lib/webAnalytics.ts).
  const [running, setRunning] = useState(0);
  const box = useRef<HTMLElement>(null);
  const floats = useFloatingNotice(box, view !== 'hidden');

  useEffect(() => {
    const apply = () => {
      setView(readConsent() === null ? 'ask' : 'hidden');
      setRunning(0);
      setAnswers((n) => n + 1);
      if (!analyticsGrant()) stopWebAnalytics();
    };
    apply();
    return onConsentChange(apply);
  }, []);

  const answer = (choice: ConsentChoice) => {
    if (!writeConsent(choice)) setView('not_saved');
  };

  // Who is signed in, before PostHog starts and each time it changes.
  const userId = user?.id;
  const email = realEmail(user?.email) ?? undefined;
  useEffect(() => {
    if (!isLoading) setAnalyticsAccount(userId ? { id: userId, email } : null);
  }, [isLoading, userId, email]);

  // Starts PostHog once the session is known, if the stored answer allows it.
  useEffect(() => {
    if (isLoading || !answers || !analyticsGrant()) return;
    let latest = true;
    void startWebAnalytics().then((on) => {
      if (on && latest) setRunning(answers);
    });
    return () => {
      latest = false;
    };
  }, [isLoading, answers]);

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

  // The page the visitor is on, and each one they go to; a new run counts the page again.
  const pageViews = running ? <PageViews key={running} /> : null;

  if (view === 'hidden') return pageViews;

  return (
    <>
      {pageViews}
      <section ref={box} role="region" aria-label={t('cookie_consent.label')} style={{ ...banner, ...(floats ? floating : inThePage) }}>
        <h2 style={{ fontSize: '0.95rem', fontWeight: 700, margin: '0 0 0.35rem' }}>{t('cookie_consent.title')}</h2>
        <p style={{ fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0 0 0.85rem' }}>
          {t(view === 'ask' ? 'cookie_consent.body' : 'cookie_consent.not_saved')}{' '}
          <Link href="/cookies" style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
            {t('cookie_consent.more')}
          </Link>
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end' }}>
          {view === 'ask' ? (
            <>
              <button type="button" onClick={() => answer('essential')} style={secondButton}>
                {t('cookie_consent.essential_only')}
              </button>
              <button type="button" onClick={() => answer('all')} style={button}>
                {t('cookie_consent.accept')}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setView('hidden')} style={button}>
              {t('cookie_consent.not_saved_close')}
            </button>
          )}
        </div>
      </section>
    </>
  );
}
