// ============================================================
// What of an address reaches PostHog on the web (TG-16): the page as its route
// and the campaign (utm_*), never a secret, a personal code or the id of an ad.
// What posthog-js keeps in the visitor's browser has no id of an ad and, in the
// address of the first page, the secrets of the query masked; the path, the
// utm_* and the referrer of that page stay as they came (not sent).
// The banner, lib/webAnalytics.ts and posthog-js are the real ones; the session
// and the network are fakes (posthogNetwork.ts).
// ============================================================

import { act, useState } from 'react';
import { createRequire } from 'node:module';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import {
  POSTHOG_TEST_KEY, everyWayOut, installPosthogNetwork, resetPosthogNetwork, sent, settle, type SentEvent,
} from '../../__tests__/posthogNetwork';

interface Session { user: { id: string; email?: string } | null; isLoading: boolean }
const auth = vi.hoisted(() => ({ session: { user: null, isLoading: false } as Session }));
vi.mock('@/app/providers', () => ({ useAuth: () => auth.session }));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('next/link', () => ({ default: () => null }));

import { CookieConsent } from '@/components/CookieConsent';
import { clearConsent, writeConsent } from '@/lib/cookieConsent';
import { stopWebAnalytics } from '@/lib/webAnalytics';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

// The link of the confirmation email: qpSafeUrl (supabase/functions/_shared)
// percent-encodes the first character of the token.
// Made-up values, put together at run time: written whole, the secret scan of CI takes them for keys.
const TOKEN = ['42f8bcff025a798f', '46d763068ff8c312', '38b75cabc3717b70', 'e8502648afc3f541'].join('');
const LINK_TOKEN = `%34${TOKEN.slice(1)}`;
const SHARE_TOKEN = ['abc123', 'def456'].join('').repeat(3).slice(0, 32);
/** What posthog-js reads by name from the query of an address, from its own code. */
const { CAMPAIGN_PARAMS } = createRequire(createRequire(import.meta.url).resolve('posthog-js'))(
  '@posthog/browser-common/utils/event-utils',
) as { CAMPAIGN_PARAMS: string[] };

function setLocation(url: string, referrer = '') {
  window.history.replaceState(null, '', url);
  Object.defineProperty(document, 'referrer', { configurable: true, get: () => referrer });
}

let rerender!: () => Promise<void>;
/** Opens a page of the site, with the consent already given. */
async function openPage(user: Session['user'] = null) {
  auth.session = { user, isLoading: false };
  function Page() {
    const [, setTurn] = useState(0);
    rerender = async () => {
      await act(async () => setTurn((n) => n + 1));
      await act(settle);
    };
    return <CookieConsent />;
  }
  await renderScreen(Page);
  await act(settle);
}

/** Everything sent, once every way out of posthog-js has run (the closing of the page included). */
async function everythingSent(): Promise<SentEvent[]> {
  await everyWayOut();
  return sent.flatMap((s) => s.events);
}

const PH = /^(__)?ph_/;
/** What posthog-js keeps in this browser: its storage and its cookies. */
function kept(): string {
  const entries = [...Object.entries(localStorage), ...Object.entries(sessionStorage)].filter(([k]) => PH.test(k));
  const cookies = document.cookie.split(/; */).filter((c) => PH.test(c));
  return decodeURIComponent(JSON.stringify([entries, cookies]));
}

function expireCookies() {
  for (const cookie of document.cookie.split(/; */).filter(Boolean)) {
    document.cookie = `${cookie.split('=')[0]}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

beforeAll(installPosthogNetwork);
beforeEach(() => {
  resetPosthogNetwork();
  setLocation('/');
  writeConsent('all');
});
afterEach(() => {
  clearConsent();
  stopWebAnalytics();
  vi.unstubAllEnvs();
  localStorage.clear();
  sessionStorage.clear();
  expireCookies();
  setLocation('/');
});

describe('with the consent, PostHog gets', () => {
  it('no token of the confirmation email, encoded as the email sends it, and the browser keeps that parameter masked', async () => {
    const page = `http://localhost:3000/auth/email-confirmed?token=${LINK_TOKEN}`;
    setLocation(`${page}&utm_source=correo&utm_content=${LINK_TOKEN}`, page);
    // Signed in, so the events also carry what posthog-js keeps of the person's first page.
    await openPage({ id: 'user-1', email: 'ana@example.com' });
    const events = await everythingSent();

    expect(events.map((e) => e.event)).toEqual(expect.arrayContaining(['$identify', '$pageview']));
    expect(JSON.stringify(events)).not.toContain(TOKEN.slice(1));
    expect(events.find((e) => e.event === '$pageview')?.properties).toMatchObject({
      $pathname: '/auth/email-confirmed',
      $current_url: 'http://localhost:3000/auth/email-confirmed?utm_source=correo',
      utm_source: 'correo',
    });
    const stored = JSON.parse(localStorage.getItem(`ph_${POSTHOG_TEST_KEY}_posthog`)!) as { $initial_person_info: { u: string } };
    expect(stored.$initial_person_info.u).toMatch(/\/auth\/email-confirmed\?token=<masked>&/);
  });

  const SECRETS = /abc123def456|ABCD1234|ANA2026|7d1f0c52|para ana|para%20ana|eyJ/;

  it.each([
    [`/track/share/${SHARE_TOKEN}`, '/track/share/[token]'],
    ['/gift/ABCD1234', '/gift/[code]'],
    ['/refer/ANA2026', '/refer/[code]'],
    ['/rides/7d1f0c52-0b1e-4c55-9a3b-5f2f6f1f2a10', '/rides/[id]'],
  ])('%s as the page %s, with no token, code or id', async (address, route) => {
    setLocation(address);
    await openPage();
    const events = await everythingSent();

    expect(events.filter((e) => e.event === '$pageview').map((e) => e.properties?.$pathname)).toEqual([route]);
    expect(JSON.stringify(events)).not.toMatch(SECRETS);
  });

  it.each([
    [`/login?return=%2Ftrack%2Fshare%2F${SHARE_TOKEN}&ref=ANA2026`, '/login'],
    ['/wallet?intent=7d1f0c52-0b1e-4c55-9a3b-5f2f6f1f2a10', '/wallet'],
    ['/blog?q=taxi%20para%20ana', '/blog'],
    [`/auth/callback#access_token=eyJ.${SHARE_TOKEN}&refresh_token=r1`, '/auth/callback'],
  ])('%s as the page %s, without the query or the fragment, sent or kept', async (address, route) => {
    setLocation(address);
    await openPage();
    const events = await everythingSent();

    expect(events.filter((e) => e.event === '$pageview').map((e) => e.properties?.$pathname)).toEqual([route]);
    expect(JSON.stringify(events)).not.toMatch(SECRETS);
    expect(kept()).not.toMatch(SECRETS);
  });

  it('every page of the blog list that is opened, with its address without the query', async () => {
    setLocation('/blog?q=taxi');
    await openPage();
    for (const url of ['/blog', '/blog?page=2', '/blog?page=2&utm_source=correo', '/cookies']) {
      setLocation(url);
      await rerender();
    }
    const events = await everythingSent();

    expect(events.filter((e) => e.event === '$pageview').map((e) => e.properties?.$current_url)).toEqual([
      'http://localhost:3000/blog',
      'http://localhost:3000/blog',
      'http://localhost:3000/blog',
      'http://localhost:3000/cookies',
    ]);
  });

  it('of a campaign only the utm_*, not the ids of the ads, from the link or from a cookie', async () => {
    const ids = CAMPAIGN_PARAMS.filter((name) => !name.startsWith('utm_'));
    expect(ids).toEqual(expect.arrayContaining(['gclid', 'fbclid', 'gad_source', 'mc_cid']));
    const cookies = ['li_fat_id=adid-cookie-li', '_fbc=fb.1.1765350000000.adidCookieFbc', '_fbp=fb.1.1765350000000.1098115397'];
    for (const cookie of cookies) document.cookie = `${cookie}; path=/`;
    setLocation(`/?utm_source=correo&${ids.map((name) => `${name}=adid-${name}`).join('&')}`);
    await openPage({ id: 'user-1' });
    setLocation('/blog');
    await rerender();
    const events = await everythingSent();

    expect(events.filter((e) => e.event === '$pageview').map((e) => e.properties?.$pathname)).toEqual(['/', '/blog']);
    expect(events.find((e) => e.event === '$pageview')?.properties).toMatchObject({ utm_source: 'correo' });
    const names = new Set(
      events.flatMap((e) => {
        const { $set, $set_once } = e as { $set?: object; $set_once?: object };
        return [e.properties ?? {}, $set ?? {}, $set_once ?? {}].flatMap((p) => Object.keys(p));
      }),
    );
    const ofAds = [...ids, 'fbc', 'fbp'].flatMap((name) => [name, `$${name}`, `$initial_${name}`, `$session_entry_${name}`]);
    expect(ofAds.filter((name) => names.has(name))).toEqual([]);
    expect(JSON.stringify(events)).not.toMatch(/adid|1098115397/i);
    expect(kept()).not.toMatch(new RegExp(`adid-(${ids.join('|')})`));
  });
});
