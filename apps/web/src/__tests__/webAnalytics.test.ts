// ============================================================
// PostHog on the web, only with consent (lib/webAnalytics.ts), TG-16.
//
// Without a project key nothing loads. With one, posthog-js is loaded once,
// with no autocapture, no recording, no external scripts and no flags; the
// shared trackEvent/identifyUser reach it; the URLs it sends lose the share
// token and the login fragment; and stopping it drops every later event and
// deletes what it stored in the browser. What posthog-js itself still had to
// send is in webAnalyticsWithdrawal.test.ts, with the real library.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CaptureResult } from 'posthog-js';
import { trackEvent } from '@tricigo/utils/analytics';
import { clearConsent, writeConsent } from '../lib/cookieConsent';
import {
  POSTHOG_HOSTS,
  clearPosthogStorage,
  posthogOptions,
  posthogSettings,
  setAnalyticsAccount,
  startWebAnalytics,
  stopWebAnalytics,
  type PosthogLoader,
} from '../lib/webAnalytics';

interface FakeOptions extends Record<string, unknown> {
  before_send: (e: CaptureResult | null) => CaptureResult | null;
  fetch_options: { signal: AbortSignal };
}

/** posthog-js: init makes an instance per name, like the real one. */
function fakePosthog() {
  const methods = { capture: vi.fn(), identify: vi.fn(), reset: vi.fn(), set_config: vi.fn(), get_property: vi.fn() };
  const instances: (typeof methods & { __loaded: boolean })[] = [];
  const init = vi.fn((_key: string, _options: FakeOptions, _name: string) => {
    const made = { ...methods, __loaded: true };
    instances.push(made);
    return made;
  });
  return { ...methods, instances, init };
}

let ph: ReturnType<typeof fakePosthog>;
/** The options the last instance was made with. */
const options = () => ph.init.mock.calls.at(-1)![1];
let load: Mock<PosthogLoader>;

beforeEach(() => {
  ph = fakePosthog();
  load = vi.fn<PosthogLoader>(async () => ph as unknown as Awaited<ReturnType<PosthogLoader>>);
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', 'phc_test_project_key');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://us.i.posthog.com');
  writeConsent('all');
  setAnalyticsAccount(null);
});

afterEach(() => {
  clearConsent();
  stopWebAnalytics();
  vi.unstubAllEnvs();
  localStorage.clear();
});

function event(properties: Record<string, unknown>): CaptureResult {
  return { uuid: 'u', event: '$pageview', properties } as CaptureResult;
}

describe('posthogSettings', () => {
  it('needs a key; trims it and keeps an allowed host', () => {
    expect(posthogSettings('', '')).toBeNull();
    expect(posthogSettings('   ', 'https://us.i.posthog.com')).toBeNull();
    expect(posthogSettings(' phc_x ', 'https://eu.i.posthog.com/')).toEqual({ key: 'phc_x', host: 'https://eu.i.posthog.com' });
  });

  it('falls back to the US host for a host the CSP does not allow', () => {
    expect(posthogSettings('phc_x', 'https://evil.example')).toEqual({ key: 'phc_x', host: POSTHOG_HOSTS[0] });
    expect(posthogSettings('phc_x', '')?.host).toBe('https://us.i.posthog.com');
  });
});

describe('startWebAnalytics', () => {
  it('without a key it loads nothing', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', '');
    expect(await startWebAnalytics(load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('without consent it loads nothing', async () => {
    clearConsent();
    expect(await startWebAnalytics(load)).toBe(false);
    writeConsent('essential');
    expect(await startWebAnalytics(load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
  });

  it('until it is told who is signed in it loads nothing', async () => {
    vi.resetModules();
    const page = await import('../lib/webAnalytics'); // A page that has just opened.
    expect(await page.startWebAnalytics(load)).toBe(false);
    expect(load).not.toHaveBeenCalled();
    page.setAnalyticsAccount(null);
    expect(await page.startWebAnalytics(load)).toBe(true);
    page.stopWebAnalytics();
  });

  it('loads PostHog once, with no autocapture, recording, external scripts or flags', async () => {
    expect(await startWebAnalytics(load)).toBe(true);
    expect(await startWebAnalytics(load)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(ph.init).toHaveBeenCalledTimes(1);
    expect(ph.init.mock.calls[0]![0]).toBe('phc_test_project_key');
    expect(options()).toMatchObject({
      api_host: 'https://us.i.posthog.com',
      capture_pageview: false,
      disable_beacon: true,
      autocapture: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      person_profiles: 'identified_only',
    });
    expect(options().fetch_options.signal.aborted).toBe(false);
  });

  it('the shared trackEvent and the signed-in account reach PostHog, with the apps’ names', async () => {
    await startWebAnalytics(load);
    trackEvent('ride_requested', { service_type: 'moto' });
    setAnalyticsAccount({ id: 'user-1', email: 'ana@example.com' });
    expect(ph.capture).toHaveBeenCalledWith('ride_requested', { service_type: 'moto' });
    expect(ph.identify).toHaveBeenCalledWith('user-1', { email: 'ana@example.com' });
  });

  it('a failed load leaves the analytics off and can be tried again', async () => {
    const failing: PosthogLoader = async () => {
      throw new Error('blocked by an extension');
    };
    expect(await startWebAnalytics(failing)).toBe(false);
    expect(await startWebAnalytics(load)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('beforeSend', () => {
  it('removes the trip share token and the login fragment from the URLs', async () => {
    await startWebAnalytics(load);
    const out = options().before_send(
      event({
        $current_url: 'https://tricigo.com/track/share/abc123def456abc123def456',
        $pathname: '/track/share/abc123def456abc123def456',
        $referrer: 'https://tricigo.com/auth/callback#access_token=eyJ.secret&refresh_token=r1',
        $set_once: { $initial_current_url: 'https://tricigo.com/auth/email-confirmed?token=t0k3n' },
      }),
    )!;
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/abc123def456abc123def456|eyJ\.secret|refresh_token=r1|t0k3n/);
    expect(out.properties.$pathname).toBe('/track/share/[token]');
  });

  it('drops an event that carries an account that is not the one signed in', async () => {
    await startWebAnalytics(load);
    const of = (id?: string) => event(id ? { $user_id: id } : {});
    expect(options().before_send(of())).not.toBeNull();
    expect(options().before_send(of('user-1'))).toBeNull();
    setAnalyticsAccount({ id: 'user-1' });
    expect(options().before_send(of('user-1'))).not.toBeNull();
    expect(options().before_send(of('user-2'))).toBeNull();
  });

  it('drops every event once the consent is gone, also before anything told PostHog to stop', async () => {
    await startWebAnalytics(load);
    const e = event({ $current_url: 'https://tricigo.com/' });
    expect(options().before_send(e)).toEqual(e);
    localStorage.clear();
    expect(options().before_send(e)).toBeNull();
    expect(options().fetch_options.signal.aborted).toBe(true);
  });
});

describe('stopWebAnalytics', () => {
  it('stops the events, forgets the visitor and deletes what PostHog stored', async () => {
    await startWebAnalytics(load);
    localStorage.setItem('ph_phc_test_project_key_posthog', '{"distinct_id":"x"}');
    localStorage.setItem('__ph_opt_in_out_phc_test_project_key', '1');
    localStorage.setItem('tricigo_language', 'es');
    document.cookie = 'ph_phc_test_project_key_posthog=abc; path=/';
    document.cookie = 'keep_me=1; path=/';

    const { signal } = options().fetch_options;
    stopWebAnalytics();
    trackEvent('ride_requested');
    expect(ph.capture).not.toHaveBeenCalled();
    expect(options().before_send(event({}))).toBeNull();
    expect(signal.aborted).toBe(true);
    expect(ph.instances[0]!.__loaded).toBe(false);
    expect(ph.reset).toHaveBeenCalled();
    expect(ph.set_config).toHaveBeenCalledWith({ disable_persistence: true });
    expect(localStorage.getItem('ph_phc_test_project_key_posthog')).toBeNull();
    expect(localStorage.getItem('__ph_opt_in_out_phc_test_project_key')).toBeNull();
    expect(localStorage.getItem('tricigo_language')).toBe('es');
    expect(document.cookie).not.toContain('ph_phc_test_project_key_posthog');
    expect(document.cookie).toContain('keep_me=1');
    document.cookie = 'keep_me=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  });

  it('taken back while posthog-js is still downloading: it never starts, and a later yes does', async () => {
    let arrive!: () => void;
    const slow = vi.fn<PosthogLoader>(
      () => new Promise((resolve) => { arrive = () => resolve(ph as unknown as Awaited<ReturnType<PosthogLoader>>); }),
    );
    const starting = startWebAnalytics(slow);
    stopWebAnalytics();
    arrive();
    expect(await starting).toBe(false);
    trackEvent('ride_requested', { ride_id: 'r1' });
    expect(ph.init).not.toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();

    expect(await startWebAnalytics(load)).toBe(true);
    trackEvent('ride_requested', { ride_id: 'r2' });
    expect(ph.init).toHaveBeenCalledTimes(1);
    expect(ph.capture.mock.calls).toEqual([['ride_requested', { ride_id: 'r2' }]]);
  });

  it('yes, no and yes again during one download: it ends on, initialized once', async () => {
    let arrive!: () => void;
    // import() gives every caller the same download.
    const download = new Promise<Awaited<ReturnType<PosthogLoader>>>((resolve) => {
      arrive = () => resolve(ph as unknown as Awaited<ReturnType<PosthogLoader>>);
    });
    const slow: PosthogLoader = () => download;
    const first = startWebAnalytics(slow);
    stopWebAnalytics();
    const second = startWebAnalytics(slow);
    arrive();
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(ph.init).toHaveBeenCalledTimes(1);
    trackEvent('ride_rated', { ride_id: 'r1', rating: 5 });
    expect(ph.capture.mock.calls).toEqual([['ride_rated', { ride_id: 'r1', rating: 5 }]]);
  });

  it('accepting again makes another instance, and the first stays off', async () => {
    await startWebAnalytics(load);
    const first = options();
    stopWebAnalytics();
    expect(await startWebAnalytics(load)).toBe(true);
    const names = ph.init.mock.calls.map(([, , name]) => name);
    expect(new Set(names).size).toBe(2);
    expect(first.fetch_options.signal.aborted).toBe(true);
    expect(first.before_send(event({}))).toBeNull();
    expect(options().fetch_options.signal.aborted).toBe(false);
    expect(ph.instances.map((i) => i.__loaded)).toEqual([false, true]);
    trackEvent('store_link_clicked');
    expect(ph.capture).toHaveBeenCalledWith('store_link_clicked', undefined);
  });

  it('clearPosthogStorage leaves the site’s own keys', () => {
    localStorage.setItem('sb-tricigo-auth', 'session');
    localStorage.setItem('ph_x', '1');
    sessionStorage.setItem('ph_y', '1');
    clearPosthogStorage();
    expect(localStorage.getItem('sb-tricigo-auth')).toBe('session');
    expect(localStorage.getItem('ph_x')).toBeNull();
    expect(sessionStorage.getItem('ph_y')).toBeNull();
  });
});

describe('posthogOptions', () => {
  it('uses the host it is given', () => {
    expect(posthogOptions('https://eu.i.posthog.com').api_host).toBe('https://eu.i.posthog.com');
  });
});
