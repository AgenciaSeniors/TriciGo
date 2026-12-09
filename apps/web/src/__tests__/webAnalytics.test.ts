// ============================================================
// PostHog on the web, only with consent (lib/webAnalytics.ts), TG-16.
//
// Without a project key nothing loads. With one, posthog-js is loaded once,
// with no autocapture, no recording, no external scripts and no flags; the
// shared trackEvent/identifyUser reach it; the URLs it sends lose the share
// token and the login fragment; and stopping it drops every later event and
// deletes what it stored in the browser.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { CaptureResult } from 'posthog-js';
import { identifyUser, trackEvent } from '@tricigo/utils/analytics';
import {
  POSTHOG_HOSTS,
  __resetWebAnalyticsForTests,
  beforeSend,
  clearPosthogStorage,
  posthogOptions,
  posthogSettings,
  startWebAnalytics,
  stopWebAnalytics,
  type PosthogLoader,
} from '../lib/webAnalytics';

function fakePosthog() {
  return {
    init: vi.fn(),
    capture: vi.fn(),
    identify: vi.fn(),
    reset: vi.fn(),
    set_config: vi.fn(),
  };
}

let ph: ReturnType<typeof fakePosthog>;
let load: Mock<PosthogLoader>;

beforeEach(() => {
  __resetWebAnalyticsForTests();
  ph = fakePosthog();
  load = vi.fn<PosthogLoader>(async () => ph as unknown as Awaited<ReturnType<PosthogLoader>>);
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', 'phc_test_project_key');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://us.i.posthog.com');
});

afterEach(async () => {
  await stopWebAnalytics();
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

  it('loads PostHog once, with no autocapture, recording, external scripts or flags', async () => {
    expect(await startWebAnalytics(load)).toBe(true);
    expect(await startWebAnalytics(load)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(ph.init).toHaveBeenCalledTimes(1);
    const [key, options] = ph.init.mock.calls[0];
    expect(key).toBe('phc_test_project_key');
    expect(options).toMatchObject({
      api_host: 'https://us.i.posthog.com',
      capture_pageview: 'history_change',
      autocapture: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      person_profiles: 'identified_only',
    });
    expect(options.before_send).toBe(beforeSend);
  });

  it('the shared trackEvent and identifyUser reach PostHog, with the apps’ names', async () => {
    await startWebAnalytics(load);
    trackEvent('ride_requested', { service_type: 'moto' });
    identifyUser('user-1', { email: 'ana@example.com' });
    expect(ph.capture).toHaveBeenCalledWith('ride_requested', { service_type: 'moto' });
    expect(ph.identify).toHaveBeenCalledWith('user-1', { email: 'ana@example.com' });
  });

  it('a failed load leaves the analytics off and can be tried again', async () => {
    const failing: PosthogLoader = async () => {
      throw new Error('blocked by an extension');
    };
    expect(await startWebAnalytics(failing)).toBe(false);
    expect(beforeSend(event({}))).toBeNull();
    expect(await startWebAnalytics(load)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('beforeSend', () => {
  it('removes the trip share token and the login fragment from the URLs', async () => {
    await startWebAnalytics(load);
    const out = beforeSend(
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

  it('drops every event while the analytics are off', () => {
    expect(beforeSend(event({ $current_url: 'https://tricigo.com/' }))).toBeNull();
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

    await stopWebAnalytics();
    trackEvent('ride_requested');
    expect(ph.capture).not.toHaveBeenCalled();
    expect(beforeSend(event({}))).toBeNull();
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
    const stopping = stopWebAnalytics();
    arrive();
    expect(await starting).toBe(false);
    await stopping;
    trackEvent('ride_requested', { ride_id: 'r1' });
    expect(ph.init).not.toHaveBeenCalled();
    expect(ph.capture).not.toHaveBeenCalled();
    expect(beforeSend(event({}))).toBeNull();

    expect(await startWebAnalytics(load)).toBe(true);
    trackEvent('ride_requested', { ride_id: 'r2' });
    expect(ph.init).toHaveBeenCalledTimes(1);
    expect(ph.capture.mock.calls).toEqual([['ride_requested', { ride_id: 'r2' }]]);
  });

  it('yes, no and yes again during one download: it ends on, initialized once and storing', async () => {
    let arrive!: () => void;
    const slow = vi.fn<PosthogLoader>(
      () => new Promise((resolve) => { arrive = () => resolve(ph as unknown as Awaited<ReturnType<PosthogLoader>>); }),
    );
    const first = startWebAnalytics(slow);
    const stopping = stopWebAnalytics();
    const second = startWebAnalytics(slow);
    arrive();
    expect(await first).toBe(false);
    await stopping;
    expect(await second).toBe(true);
    expect(slow).toHaveBeenCalledTimes(1);
    expect(ph.init).toHaveBeenCalledTimes(1);
    expect(ph.set_config).toHaveBeenLastCalledWith({ disable_persistence: false });
    trackEvent('ride_rated', { ride_id: 'r1', rating: 5 });
    expect(ph.capture.mock.calls).toEqual([['ride_rated', { ride_id: 'r1', rating: 5 }]]);
  });

  it('starts again without loading twice, and stores again', async () => {
    await startWebAnalytics(load);
    await stopWebAnalytics();
    expect(await startWebAnalytics(load)).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(ph.set_config).toHaveBeenLastCalledWith({ disable_persistence: false });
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
