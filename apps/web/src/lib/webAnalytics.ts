// ============================================================
// PostHog on tricigo.com, only with the visitor's consent (TG-16).
//
// The same project and the same event names as the apps (packages/utils
// analytics.ts): with it the web sees the path from a visit to the app.
// posthog-js is loaded with a dynamic import when the visitor accepts the
// analytics in the banner, never before, so without consent no PostHog code
// runs and nothing of PostHog is stored in the browser.
//
// What it records: page views (the URL with the secrets of share and login
// links removed, see before_send), clicks on the store links, the events the
// shared code sends with trackEvent, and, when the visitor is signed in, the
// account id and the real email (identifyUser, like the apps). No
// autocapture, no session recording, no surveys, no scripts from PostHog's
// CDN, no feature flags.
// ============================================================

import type { CaptureResult, PostHog, PostHogConfig } from 'posthog-js';
import { initAnalytics } from '@tricigo/utils/analytics';
import { scrubUrlSecrets } from '@tricigo/utils/sentryPrivacy';

/** The PostHog hosts the Content-Security-Policy allows (next.config.ts). */
export const POSTHOG_HOSTS = ['https://us.i.posthog.com', 'https://eu.i.posthog.com'] as const;

export interface PosthogSettings {
  key: string;
  host: string;
}

/**
 * The project key and host from the build (NEXT_PUBLIC_POSTHOG_API_KEY and
 * NEXT_PUBLIC_POSTHOG_HOST). Without a key there are no analytics. A host the
 * Content-Security-Policy does not allow falls back to the US one.
 */
export function posthogSettings(
  key = process.env.NEXT_PUBLIC_POSTHOG_API_KEY,
  host = process.env.NEXT_PUBLIC_POSTHOG_HOST,
): PosthogSettings | null {
  const token = key?.trim();
  if (!token) return null;
  const wanted = host?.trim().replace(/\/+$/, '');
  const allowed = (POSTHOG_HOSTS as readonly string[]).includes(wanted ?? '') ? wanted! : POSTHOG_HOSTS[0];
  return { key: token, host: allowed };
}

let active = false;

/**
 * Drops every event while the analytics are off, and removes the secrets URLs
 * carry: the token of a trip share link and the fragment of a login link
 * (the same cleaning Sentry gets, @tricigo/utils/sentryPrivacy).
 */
export function beforeSend(event: CaptureResult | null): CaptureResult | null {
  if (!active || !event) return null;
  return scrubUrlSecrets(event);
}

export function posthogOptions(host: string): Partial<PostHogConfig> {
  return {
    api_host: host,
    // Page views on every client-side navigation of the App Router.
    capture_pageview: 'history_change',
    capture_pageleave: true,
    // Like the apps: only the events the code sends.
    autocapture: false,
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_web_experiments: true,
    disable_product_tours: true,
    disable_conversations: true,
    // No script from PostHog's CDN and no flags request: only /e/ (events).
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    person_profiles: 'identified_only',
    before_send: beforeSend,
  };
}

type Client = Pick<PostHog, 'init' | 'capture' | 'identify' | 'reset' | 'set_config'>;
/** Loads posthog-js; tests pass a fake. */
export type PosthogLoader = () => Promise<Client>;

const loadPosthog: PosthogLoader = () => import('posthog-js').then((m) => m.default);

/** null when the visitor took the consent back before posthog-js arrived. */
let client: Promise<Client | null> | null = null;
/** Goes up with every start and stop: the last answer wins over a download still on its way. */
let turn = 0;

/**
 * Starts the analytics (the visitor accepted them). Loads and initializes
 * PostHog once; a second call after stopWebAnalytics turns it back on.
 * Returns false when the build has no key, PostHog could not be loaded, or the
 * visitor changed the answer while it was loading.
 */
export async function startWebAnalytics(load: PosthogLoader = loadPosthog): Promise<boolean> {
  const settings = posthogSettings();
  if (!settings) return false;
  const mine = ++turn;
  try {
    const firstStart = !client;
    // On before init: init captures the first page view, and beforeSend drops
    // every event while the analytics are off.
    active = true;
    if (!client) {
      client = load().then((ph) => {
        if (!active) {
          client = null;
          return null;
        }
        ph.init(settings.key, posthogOptions(settings.host));
        return ph;
      });
    }
    const ph = await client;
    if (!ph || mine !== turn) return false;
    if (!firstStart) ph.set_config({ disable_persistence: false });
    initAnalytics({
      capture: (event, properties) => ph.capture(event, properties),
      identify: (userId, traits) => ph.identify(userId, traits),
      reset: () => ph.reset(),
    });
    return true;
  } catch {
    client = null;
    if (mine === turn) active = false;
    return false;
  }
}

/** Every cookie and storage key PostHog writes starts with ph_ or __ph_. */
function isPosthogKey(name: string): boolean {
  return name.startsWith('ph_') || name.startsWith('__ph_');
}

/** Removes what PostHog stored in this browser: its cookies and its localStorage and sessionStorage keys. */
export function clearPosthogStorage(): void {
  for (const store of ['localStorage', 'sessionStorage'] as const) {
    try {
      const s = window[store];
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k && isPosthogKey(k)) keys.push(k);
      }
      keys.forEach((k) => s.removeItem(k));
    } catch {
      // Storage blocked: PostHog could not write there either.
    }
  }
  try {
    const host = window.location.hostname;
    // PostHog sets its cookie on the parent domain (.tricigo.com) when it can.
    const domains = ['', `; domain=${host}`, `; domain=.${host.split('.').slice(-2).join('.')}`];
    for (const part of document.cookie.split(';')) {
      const name = part.split('=')[0]?.trim();
      if (!name || !isPosthogKey(name)) continue;
      for (const domain of domains) {
        document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
      }
    }
  } catch {
    // No document (server).
  }
}

/**
 * Stops the analytics (the visitor took the consent back on /cookies): no
 * event leaves the page from here on, PostHog forgets the visitor and what it
 * stored is deleted. On the next page load PostHog is not loaded at all. If
 * posthog-js is still downloading, it is not initialized when it arrives.
 */
export async function stopWebAnalytics(): Promise<void> {
  turn++;
  active = false;
  initAnalytics({ capture: () => {}, identify: () => {}, reset: () => {} });
  if (client) {
    try {
      const ph = await client;
      ph?.reset();
      ph?.set_config({ disable_persistence: true });
    } catch {
      // It never loaded: nothing to forget.
    }
  }
  clearPosthogStorage();
}

/** For tests: forget the loaded client. */
export function __resetWebAnalyticsForTests(): void {
  client = null;
  active = false;
}
