'use client';

/**
 * The question about news by e-mail, on the web (TG-18, point 12). The rider
 * app asks it once with MarketingConsentSheet to an account whose
 * `users.marketing_opt_in` is null; the web only asked in complete-profile and
 * in Settings, so an account created before 00618, or in the app without an
 * answer, was never asked here.
 *
 * Same rules as the app:
 * - only when the profile says exactly null (undefined = a database without the
 *   column: never ask then);
 * - only on /book, without a live ride, like the app's idle home screen;
 * - a few seconds after the page settles, never over another notice (the
 *   cookie banner);
 * - at most once per account and browser session: "Ahora no" is not an answer
 *   and asks again in the next session, like closing the app's sheet;
 * - "Sí, quiero" and "No, gracias" save it with source 'prompt'.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { authService, getSupabaseClient } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { isLiveActiveRide } from '@tricigo/utils/activeRidePoller';
import { useAuth } from '@/app/providers';
import { onConsentChange, readConsent } from '@/lib/cookieConsent';

/** Like the app: let the page settle first. */
export const MARKETING_PROMPT_DELAY_MS = 4000;

/** Only the rider's home page, at rest, like the app. */
const PROMPT_ROUTES = ['/book'];

const SESSION_KEY = 'tricigo_marketing_prompt_handled';
// When the browser will not keep it, this page load still asks only once.
const handledHere = new Set<string>();

function wasHandled(userId: string): boolean {
  if (handledHere.has(userId)) return true;
  try {
    return (window.sessionStorage.getItem(SESSION_KEY) ?? '').split(',').includes(userId);
  } catch {
    return false;
  }
}

function markHandled(userId: string): void {
  handledHere.add(userId);
  try {
    const held = (window.sessionStorage.getItem(SESSION_KEY) ?? '').split(',').filter(Boolean);
    if (!held.includes(userId)) window.sessionStorage.setItem(SESSION_KEY, [...held, userId].join(','));
  } catch {
    /* storage unavailable: the Set above still holds it */
  }
}

/** Only for tests: forget what this page load asked. */
export function resetMarketingPromptForTests(): void {
  handledHere.clear();
}

export function MarketingConsentPrompt() {
  const { t } = useTranslation('web');
  const { user, isLoading } = useAuth();
  const pathname = usePathname();
  const userId = user?.id ?? null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean | null>(null);
  // The cookie banner is another notice: wait until it was answered.
  const [cookiesAnswered, setCookiesAnswered] = useState(false);
  const current = useRef<string | null>(null);
  current.current = userId;

  useEffect(() => {
    const apply = () => setCookiesAnswered(readConsent() !== null);
    apply();
    return onConsentChange(apply);
  }, []);

  const onPromptRoute = !!pathname && PROMPT_ROUTES.includes(pathname);

  useEffect(() => {
    if (isLoading || !userId || !onPromptRoute || !cookiesAnswered || shownFor || wasHandled(userId)) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const profile = await authService.getUserById(userId);
        if (cancelled || current.current !== userId || wasHandled(userId)) return;
        // Exactly null: never asked. Undefined (no column) or an answer: nothing to ask.
        if (profile?.marketing_opt_in !== null) return;
        // A more recently created future booking can hide an ongoing ride in
        // getActiveRide. Apply isLiveActiveRide's scheduling rule before LIMIT: a
        // scheduled ride still searching is live once the server opened its search
        // (scheduled_notified, 00739; 20 minutes before its hour with 00740), and
        // only a row without the flag waits for its hour.
        const now = Date.now();
        const { data: ride, error } = await getSupabaseClient()
          .from('rides')
          .select('id,customer_id,status,is_scheduled,scheduled_notified,scheduled_at')
          .eq('customer_id', userId)
          .in('status', ['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'])
          .or(`status.neq.searching,is_scheduled.is.null,is_scheduled.eq.false,scheduled_notified.is.true,and(scheduled_notified.is.null,or(scheduled_at.is.null,scheduled_at.lte.${new Date(now).toISOString()}))`)
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        if (cancelled || current.current !== userId || wasHandled(userId)) return;
        // Match the banner: a future scheduled ride is not in progress yet.
        // A live ride or a failed lookup leaves the next visit free to ask.
        if (ride && ride.customer_id === userId && isLiveActiveRide(ride, now)) return;
        markHandled(userId);
        setShownFor(userId);
      } catch {
        /* the next page or session asks */
      }
    }, MARKETING_PROMPT_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isLoading, userId, onPromptRoute, cookiesAnswered, shownFor]);

  // Leaving home dismisses this session's question; it must not reappear on
  // return without a new ride check. An account switch also clears it.
  useEffect(() => {
    if (shownFor && (shownFor !== userId || !onPromptRoute)) setShownFor(null);
  }, [shownFor, userId, onPromptRoute]);

  const answer = useCallback(async (optIn: boolean) => {
    const id = shownFor;
    if (!id || saving !== null) return;
    setSaving(optIn);
    try {
      await authService.setMarketingOptIn(id, optIn, 'prompt');
    } catch (err) {
      // Like the app: the question closes; Settings still has the switch.
      console.warn('[MarketingConsentPrompt] Failed to save marketing consent', err);
    } finally {
      setSaving(null);
      setShownFor(null);
    }
  }, [shownFor, saving]);

  const later = useCallback(() => {
    if (saving !== null) return;
    setShownFor(null);
  }, [saving]);

  useEffect(() => {
    if (!shownFor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') later();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shownFor, later]);

  if (!shownFor || shownFor !== userId || !onPromptRoute || !cookiesAnswered) return null;

  const busy = saving !== null;
  const button = (primary: boolean): React.CSSProperties => ({
    flex: '1 1 8rem',
    padding: '0.65rem 1rem',
    borderRadius: '0.75rem',
    border: primary ? 'none' : '1px solid var(--border)',
    background: primary ? 'var(--primary)' : 'transparent',
    color: primary ? 'var(--on-primary)' : 'var(--text-primary)',
    fontWeight: 600,
    fontSize: '0.9rem',
    cursor: busy ? 'not-allowed' : 'pointer',
    opacity: busy ? 0.7 : 1,
  });

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="marketing-prompt-title"
      aria-describedby="marketing-prompt-body"
      style={{
        position: 'fixed',
        left: '1rem',
        right: '1rem',
        bottom: '1rem',
        zIndex: 60,
        maxWidth: 440,
        margin: '0 auto',
        padding: '1.25rem',
        background: 'var(--bg-card)',
        color: 'var(--text-primary)',
        border: '1px solid var(--border-light)',
        borderRadius: '1rem',
        boxShadow: '0 10px 30px rgba(0,0,0,0.18)',
      }}
    >
      <h2 id="marketing-prompt-title" style={{ margin: '0 0 0.4rem', fontSize: '1.05rem', fontWeight: 700 }}>
        {t('profile.marketing_prompt_title', { ns: 'common' })}
      </h2>
      <p id="marketing-prompt-body" style={{ margin: '0 0 1rem', fontSize: '0.9rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
        {t('profile.marketing_prompt_body', { ns: 'common' })}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
        <button type="button" disabled={busy} onClick={() => answer(true)} style={button(true)}>
          {t('profile.marketing_prompt_yes', { ns: 'common' })}
        </button>
        <button type="button" disabled={busy} onClick={() => answer(false)} style={button(false)}>
          {t('profile.marketing_prompt_no', { ns: 'common' })}
        </button>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={later}
        style={{ display: 'block', margin: '0.6rem auto 0', padding: '0.3rem 0.6rem', background: 'transparent', border: 'none', color: 'var(--text-secondary)', fontSize: '0.85rem', cursor: busy ? 'not-allowed' : 'pointer' }}
      >
        {t('profile.marketing_prompt_later', { ns: 'common' })}
      </button>
    </div>
  );
}
