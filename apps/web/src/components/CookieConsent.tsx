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
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslation } from '@tricigo/i18n/web';
import { trackEvent } from '@tricigo/utils/analytics';
import { realEmail } from '@tricigo/utils/validation';
import { useAuth } from '@/app/providers';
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

/**
 * The notice follows the footer in the DOM. If it covers keyboard
 * focus, leave it there in normal flow for the rest of this prompt. Switching
 * back as soon as focus enters it could move a button during a click.
 */
function useNoticePosition(visible: boolean) {
  const ref = useRef<HTMLElement>(null);
  const [inFlow, setInFlow] = useState(false);

  useEffect(() => {
    if (!visible) {
      setInFlow(false);
      return;
    }
    const notice = ref.current;
    if (!notice || inFlow) return;
    const check = () => {
      const target = document.activeElement;
      if (!target?.matches(':focus-visible') || notice.contains(target)) return;
      const focus = target.getBoundingClientRect();
      const box = notice.getBoundingClientRect();
      const ring = 4; // globals.css outline and offset
      if (
        focus.bottom + ring > box.top && focus.top - ring < box.bottom &&
        focus.right + ring > box.left && focus.left - ring < box.right
      ) {
        setInFlow(true);
      }
    };
    check();
    document.addEventListener('focusin', check);
    // Focus can arrive before smooth scrolling finishes, including in a nested scroller.
    document.addEventListener('scroll', check, true);
    window.addEventListener('resize', check);
    return () => {
      document.removeEventListener('focusin', check);
      document.removeEventListener('scroll', check, true);
      window.removeEventListener('resize', check);
    };
  }, [visible, inFlow]);

  return { ref, inFlow };
}

export function CookieConsent() {
  const { t } = useTranslation('web');
  const { user, isLoading } = useAuth();
  // 'hidden' until mounted: the server and the first client render show no
  // banner, so the HTML is the same for everyone and crawlers see no banner.
  const [view, setView] = useState<'hidden' | 'ask' | 'not_saved'>('hidden');
  const { ref, inFlow } = useNoticePosition(view !== 'hidden');
  // Goes up each time the stored answer is applied: on load and on every change in any tab.
  const [answers, setAnswers] = useState(0);
  // Which of them PostHog is on for, 0 when it is off. What may be sent is not
  // decided with it: every event asks the stored answer (lib/webAnalytics.ts).
  const [running, setRunning] = useState(0);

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
      <section
        ref={ref}
        role="region"
        aria-label={t('cookie_consent.label')}
        style={{
          position: inFlow ? 'static' : 'fixed',
          width: inFlow ? 'calc(100% - 32px)' : undefined,
          left: 16,
          right: 16,
          bottom: 16,
          zIndex: 9000,
          maxWidth: 560,
          // A fixed notice cannot be recovered by scrolling the page. Keep 16px above and below.
          maxHeight: 'calc(100dvh - 32px)',
          overflowY: 'auto',
          margin: inFlow ? '16px auto' : '0 auto',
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
          <Link href="/cookies" style={{ color: 'var(--primary-text)', fontWeight: 600 }}>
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
                  color: 'var(--on-primary)',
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
                color: 'var(--on-primary)',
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
    </>
  );
}
