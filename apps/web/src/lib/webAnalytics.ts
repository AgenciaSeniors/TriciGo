// ============================================================
// PostHog on tricigo.com, only with the visitor's consent (TG-16).
//
// The same project and the same event names as the apps (packages/utils
// analytics.ts): with it the web sees the path from a visit to the app.
// posthog-js is loaded with a dynamic import when the visitor accepts the
// analytics in the banner, never before, so without consent no PostHog code
// runs and nothing of PostHog is stored in the browser.
//
// What it records: page views (the page as its route and the campaign, see
// before_send and lib/analyticsPrivacy.ts), clicks on the store links, the events the
// shared code sends with trackEvent, and, when the visitor is signed in, the
// account id and the real email ($identify, like the apps). No
// autocapture, no session recording, no surveys, no scripts from PostHog's
// CDN, no feature flags.
// ============================================================

import type { CaptureResult, PostHog, PostHogConfig } from 'posthog-js';
import { initAnalytics } from '@tricigo/utils/analytics';
import { scrubUrlSecrets } from '@tricigo/utils/sentryPrivacy';
import { AD_IDS, cleanEvent } from './analyticsPrivacy';
import { analyticsGrant } from './cookieConsent';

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

export function posthogOptions(host: string): Partial<PostHogConfig> {
  return {
    api_host: host,
    // The banner sends them (CookieConsent): posthog-js hooks the navigation once
    // per page load, and an instance made by accepting again would get none.
    capture_pageview: false,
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
    // Closing the page uses fetch (keepalive), which checks the consent; a beacon cannot.
    disable_beacon: true,
    // before_send decides what is sent (cleanEvent). These keep the click ids of
    // the ads, the secrets of the query and the login fragment out of what
    // posthog-js stores in the browser too, as the first page of the person.
    mask_personal_data_properties: true,
    custom_personal_data_properties: ['token', 'code', 'ref', 'promo', 'intent', 'return', 'q', ...AD_IDS],
    disable_capture_url_hashes: true,
  };
}

type Instance = Pick<PostHog, 'capture' | 'identify' | 'reset' | 'get_property' | 'set_config' | '__loaded'>;
interface Library {
  init(key: string, config: Partial<PostHogConfig>, name: string): Instance;
}
/** Loads posthog-js; tests pass a fake. */
export type PosthogLoader = () => Promise<Library>;

const loadPosthog: PosthogLoader = () => import('posthog-js').then((m) => m.default);

/** PostHog under one "Aceptar". Withdrawing ends it for good; accepting again makes another. */
interface Run {
  grant: string;
  aborter: AbortController;
  posthog: Instance | null;
  ready: Promise<boolean>;
}
let current: Run | null = null;
let runs = 0;

/** How long posthog-js waits for an answer before it sends a request again. */
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * May this run measure now? Asked before init, before every capture and change
 * of account, and again before every request: the stored answer may have changed
 * in another tab. `grant` is only what the stored value is compared with.
 */
function isAllowed(run: Run): boolean {
  return run === current && analyticsGrant() === run.grant;
}

/** Where posthog-js keeps the id given to identify(); every event carries it. */
const ACCOUNT_PROPERTY = '$user_id';

export interface AnalyticsAccount {
  id: string;
  email?: string;
}
/** Who is signed in: null without a session, undefined until the page knows. PostHog does not start before that. */
let account: AnalyticsAccount | null | undefined;

/**
 * Gives PostHog the signed-in account, or none. It keeps the last one in the
 * browser, so a session that ended while the page was closed, or another
 * person's, would count for the account that was there before.
 */
function followAccount(ph: Instance): void {
  const stored: unknown = ph.get_property(ACCOUNT_PROPERTY);
  if (stored && stored !== account?.id) ph.reset(true);
  if (account) ph.identify(account.id, { email: account.email });
}

/** Tells the analytics who is signed in, on load and each time it changes. */
export function setAnalyticsAccount(next: AnalyticsAccount | null): void {
  account = next;
  const run = current;
  if (run?.posthog && isAllowed(run)) followAccount(run.posthog);
}

/**
 * Drops the event without consent, or when it carries an account that is not
 * the one signed in. Of an address it keeps the page as its route and the
 * campaign (lib/analyticsPrivacy.ts), and then cleans it like Sentry's
 * (@tricigo/utils/sentryPrivacy).
 */
function beforeSend(run: Run) {
  return (event: CaptureResult | null): CaptureResult | null => {
    if (!event || !isAllowed(run)) return null;
    const carried: unknown = event.properties?.[ACCOUNT_PROPERTY];
    if (carried && carried !== account?.id) return null;
    return scrubUrlSecrets(cleanEvent(event));
  };
}

/**
 * before_send only sees an event when it is captured. posthog-js then keeps it
 * for seconds in a batch, or longer if it failed, and empties both when the
 * page closes. It reads these options for each fetch, so the consent is checked
 * there too: with an aborted signal the browser makes no request, and one
 * already on its way is cut. Chromium does not cut a keepalive request, so only
 * the ones made while the page closes, which need it, are keepalive.
 *
 * The signal takes the place of the one of posthog-js, which ends a request
 * without an answer after a minute so that it is sent again: each request gets
 * its own, which does that too and is cut with the run.
 */
function fetchOptions(run: Run): PostHogConfig['fetch_options'] {
  const options = {
    get signal() {
      if (!isAllowed(run)) run.aborter.abort();
      const request = new AbortController();
      if (run.aborter.signal.aborted) request.abort();
      else {
        setTimeout(() => request.abort(), REQUEST_TIMEOUT_MS);
        run.aborter.signal.addEventListener('abort', () => request.abort(), { signal: request.signal });
      }
      return request.signal;
    },
    get keepalive() {
      return window.event?.type === 'pagehide';
    },
  };
  return options as PostHogConfig['fetch_options'];
}

async function launch(run: Run, settings: PosthogSettings, load: PosthogLoader): Promise<boolean> {
  try {
    const library = await load();
    if (!isAllowed(run)) return false;
    // A name of its own: posthog-js has no way to empty its queues, so each
    // "Aceptar" gets a new instance and the old one never sends again.
    const ph = library.init(
      settings.key,
      { ...posthogOptions(settings.host), before_send: beforeSend(run), fetch_options: fetchOptions(run) },
      `web_${++runs}`,
    );
    run.posthog = ph;
    // Before anything can be sent with it.
    followAccount(ph);
    /** Calls PostHog if it may; if not, turns it off and deletes what it stored. */
    const ifAllowed = (call: () => void) => {
      if (isAllowed(run)) call();
      else if (run === current) stopWebAnalytics();
    };
    initAnalytics({
      capture: (event, properties) => ifAllowed(() => ph.capture(event, properties)),
      // The session decides who it is (setAnalyticsAccount), not a call from a page.
      identify: () => {},
      reset: () => {},
    });
    return true;
  } catch {
    if (current === run) current = null;
    return false;
  }
}

/** Ends a run: its requests are cut, what it had waiting is never sent and it captures nothing more. */
function end(run: Run): void {
  if (current === run) current = null;
  run.aborter.abort();
  initAnalytics({ capture: () => {}, identify: () => {}, reset: () => {} });
  const ph = run.posthog;
  if (!ph) return;
  try {
    ph.reset();
    ph.set_config({ disable_persistence: true });
  } catch {
    // It still stops below.
  }
  // An instance that is not loaded drops its queues instead of sending them.
  ph.__loaded = false;
}

/**
 * Starts the analytics if the visitor accepted them and the page knows who is
 * signed in. Calling it again for the same "Aceptar" changes nothing. Returns
 * false without consent, without the session known or without a key in the
 * build, when PostHog could not be loaded, and when the answer changed while it
 * was loading.
 */
export function startWebAnalytics(load: PosthogLoader = loadPosthog): Promise<boolean> {
  const settings = posthogSettings();
  const grant = analyticsGrant();
  if (!settings || !grant || account === undefined) return Promise.resolve(false);
  if (current?.grant === grant) return current.ready;
  if (current) end(current);
  const run: Run = { grant, aborter: new AbortController(), posthog: null, ready: Promise.resolve(false) };
  current = run;
  run.ready = launch(run, settings, load);
  return run.ready;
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
 * Stops the analytics (the visitor withdrew the consent, here or in another
 * tab): from here on nothing leaves the page, not even what was waiting to be
 * sent, and what PostHog stored is deleted. If posthog-js is still downloading,
 * it is not initialized when it arrives.
 */
export function stopWebAnalytics(): void {
  if (current) end(current);
  clearPosthogStorage();
}
