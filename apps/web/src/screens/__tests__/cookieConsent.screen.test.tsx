// ============================================================
// The cookie banner (components/CookieConsent.tsx), TG-16.
//
// Without an answer the banner shows and PostHog is not started. "Solo
// esenciales" never starts it; "Aceptar" does, and then the signed-in account
// is identified and the store links are counted. A stored answer is applied
// without the banner; taking it back on /cookies stops PostHog and brings the
// banner back. The server HTML has no banner.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { act } from 'react';
import { getButton, press, queryAllButtons, renderScreen, screenText, flush } from '@tricigo/screen-test/dom';

const auth = vi.hoisted(() => ({ user: null as null | { id: string; email?: string }, isLoading: false }));
const analytics = vi.hoisted(() => ({
  start: vi.fn(async () => true),
  stop: vi.fn(async () => {}),
}));
const shared = vi.hoisted(() => ({
  identifyUser: vi.fn(),
  resetAnalytics: vi.fn(),
  trackEvent: vi.fn(),
}));

vi.mock('@/app/providers', () => ({ useAuth: () => auth }));
vi.mock('@/lib/webAnalytics', () => ({ startWebAnalytics: analytics.start, stopWebAnalytics: analytics.stop }));
vi.mock('@tricigo/utils/analytics', () => shared);
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { CookieConsent, storeLinkTarget } from '../../components/CookieConsent';
import { CookieChoiceButton } from '../../components/CookieChoiceButton';
import { CONSENT_STORAGE_KEY, clearConsent, readConsent } from '../../lib/cookieConsent';

function stored(choice: string, v = 1) {
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v, choice, at: '2026-12-05T00:00:00.000Z' }));
}

beforeEach(() => {
  localStorage.clear();
  auth.user = null;
  auth.isLoading = false;
});

describe('cookie banner', () => {
  it('asks without an answer, and starts nothing', async () => {
    await renderScreen(CookieConsent);
    expect(screenText()).toContain('Cookies en TriciGo');
    expect(screenText()).toContain('Usamos cookies esenciales para que el sitio funcione.');
    expect(document.querySelector('a[href="/cookies"]')).not.toBeNull();
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('"Solo esenciales" closes it, remembers it and never starts PostHog', async () => {
    await renderScreen(CookieConsent);
    await press(getButton('Solo esenciales'));
    expect(screenText()).not.toContain('Cookies en TriciGo');
    expect(readConsent()).toBe('essential');
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('"Aceptar" closes it, remembers it and starts PostHog once', async () => {
    await renderScreen(CookieConsent);
    await press(getButton('Aceptar'));
    expect(screenText()).not.toContain('Cookies en TriciGo');
    expect(readConsent()).toBe('all');
    expect(analytics.start).toHaveBeenCalledTimes(1);
  });

  it('applies a stored answer without asking', async () => {
    stored('all');
    await renderScreen(CookieConsent);
    expect(queryAllButtons('Aceptar')).toHaveLength(0);
    expect(analytics.start).toHaveBeenCalledTimes(1);

    await act(async () => clearConsent());
    await flush();
    expect(screenText()).toContain('Cookies en TriciGo');
    expect(analytics.stop).toHaveBeenCalledTimes(1);
  });

  it('stops PostHog when the answer is taken back while it is still starting', async () => {
    analytics.start.mockImplementationOnce(() => new Promise<boolean>(() => {}));
    await renderScreen(CookieConsent);
    await press(getButton('Aceptar'));
    expect(analytics.start).toHaveBeenCalledTimes(1);
    await act(async () => clearConsent());
    expect(analytics.stop).toHaveBeenCalledTimes(1);
  });

  it('a stored "essential" keeps PostHog off without asking', async () => {
    stored('essential');
    await renderScreen(CookieConsent);
    expect(queryAllButtons('Aceptar')).toHaveLength(0);
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('asks again when the answer is from an older version or unreadable', async () => {
    stored('all', 0);
    await renderScreen(CookieConsent);
    expect(getButton('Aceptar')).toBeTruthy();
    expect(analytics.start).not.toHaveBeenCalled();
  });

  it('the server HTML has no banner', () => {
    expect(renderToString(<CookieConsent />)).toBe('');
  });
});

describe('after "Aceptar"', () => {
  it('identifies the signed-in account like the apps, without the synthetic phone email', async () => {
    auth.user = { id: 'user-1', email: 'phone_5355550199@tricigo.app' };
    stored('all');
    await renderScreen(CookieConsent);
    expect(shared.identifyUser).toHaveBeenCalledWith('user-1', { email: undefined });
  });

  it('identifies nobody before the visitor accepts', async () => {
    auth.user = { id: 'user-1', email: 'ana@example.com' };
    await renderScreen(CookieConsent);
    expect(shared.identifyUser).not.toHaveBeenCalled();
    await press(getButton('Aceptar'));
    expect(shared.identifyUser).toHaveBeenCalledWith('user-1', { email: 'ana@example.com' });
  });

  it('counts the clicks on the store links, and nothing else', async () => {
    stored('all');
    await renderScreen(CookieConsent);
    const links = document.createElement('div');
    links.innerHTML = `
      <a id="play" href="https://play.google.com/store/apps/details?id=app.tricigo.client"><span id="inner">Google Play</span></a>
      <a id="ios-driver" href="https://apps.apple.com/app/id6785157051">App Store</a>
      <a id="blog" href="/blog">Blog</a>`;
    document.body.appendChild(links);
    const noNav = (e: Event) => e.preventDefault();
    document.addEventListener('click', noNav);
    try {
      (document.getElementById('inner') as HTMLElement).click();
      (document.getElementById('ios-driver') as HTMLElement).click();
      (document.getElementById('blog') as HTMLElement).click();
    } finally {
      document.removeEventListener('click', noNav);
    }
    expect(shared.trackEvent.mock.calls).toEqual([
      ['store_link_clicked', { store: 'google_play', app: 'client', path: '/' }],
      ['store_link_clicked', { store: 'app_store', app: 'driver', path: '/' }],
    ]);
  });

  it('does not count store clicks without consent', async () => {
    await renderScreen(CookieConsent);
    const a = document.createElement('a');
    a.href = 'https://apps.apple.com/app/id6785157005';
    a.addEventListener('click', (e) => e.preventDefault());
    document.body.appendChild(a);
    a.click();
    expect(shared.trackEvent).not.toHaveBeenCalled();
  });
});

describe('storeLinkTarget', () => {
  it('knows the four store links and nothing else', () => {
    expect(storeLinkTarget('https://play.google.com/store/apps/details?id=app.tricigo.driver')).toEqual({ store: 'google_play', app: 'driver' });
    expect(storeLinkTarget('https://apps.apple.com/app/id6785157005')).toEqual({ store: 'app_store', app: 'client' });
    expect(storeLinkTarget('https://play.google.com/store/apps/details?id=com.other')).toBeNull();
    expect(storeLinkTarget('https://apps.apple.com/app/id67851570059')).toBeNull();
    expect(storeLinkTarget('https://evil.example/apps.apple.com/app/id6785157005')).toBeNull();
    expect(storeLinkTarget('/conductores')).toBeNull();
  });
});

describe('the /cookies button', () => {
  it('shows the current choice and takes it back', async () => {
    stored('all');
    await renderScreen(CookieChoiceButton);
    expect(screenText()).toContain('Aceptaste las cookies de analítica.');
    await press(getButton('Cambiar mi elección'));
    expect(readConsent()).toBeNull();
    expect(screenText()).toContain('Todavía no elegiste');
  });
});
