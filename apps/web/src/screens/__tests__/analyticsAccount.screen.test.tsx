// ============================================================
// Every event on the web belongs to whoever is signed in at that moment, or to
// nobody (TG-16).
//
// PostHog keeps the last account in the browser. A page opened without a
// session went on counting for that person (cross-review pr1375-r6, P1-1). The
// banner, lib/webAnalytics.ts and posthog-js are the real ones; the session and
// the network are fakes.
// ============================================================

import { act, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { trackEvent } from '@tricigo/utils/analytics';
import {
  POSTHOG_TEST_KEY, everyWayOut, installPosthogNetwork, pass, resetPosthogNetwork, sent, settle, type SentEvent,
} from '../../__tests__/posthogNetwork';

interface Session { user: { id: string; email?: string } | null; isLoading: boolean }
const auth = vi.hoisted(() => ({ session: { user: null, isLoading: true } as Session }));
vi.mock('@/app/providers', () => ({ useAuth: () => auth.session }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: () => null }));

import { CookieConsent } from '@/components/CookieConsent';
import { clearConsent, writeConsent } from '@/lib/cookieConsent';
import { posthogOptions, stopWebAnalytics } from '@/lib/webAnalytics';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const FORMER = { id: 'former-account', email: 'former@example.com' };
const CURRENT = { id: 'current-account', email: 'current@example.com' };

let visits = 0;
/** An earlier visit on this browser: what the real posthog-js left stored. Returns its distinct id. */
async function earlierVisit(account: typeof FORMER | null): Promise<string> {
  const { default: posthog } = await import('posthog-js');
  const ph = posthog.init(POSTHOG_TEST_KEY, { ...posthogOptions('https://us.i.posthog.com'), before_send: () => null }, `earlier_${++visits}`);
  if (account) ph.identify(account.id, { email: account.email });
  else ph.capture('$pageview');
  await pass(5000);
  const id = ph.get_distinct_id();
  ph.__loaded = false; // That page is closed.
  expect(JSON.stringify({ ...localStorage })).toContain(id);
  sent.length = 0;
  return id;
}

let setSession!: (next: Session) => Promise<void>;
/** Opens a page of the site with this session. */
async function openPage(user: Session['user'], isLoading = false) {
  auth.session = { user, isLoading };
  function Page() {
    const [, setTurn] = useState(0);
    setSession = async (next) => {
      await act(async () => {
        auth.session = next;
        setTurn((n) => n + 1);
      });
      await act(settle);
    };
    return <CookieConsent />;
  }
  await renderScreen(Page);
  await act(settle);
}
/** A ride event, and then everything that makes PostHog send, the closing of the page included. */
async function rideAndLeave(): Promise<SentEvent[]> {
  trackEvent('ride_requested', { ride_id: 'r1' });
  await everyWayOut();
  return sent.flatMap((s) => s.events);
}
const ids = (events: SentEvent[]) => [...new Set(events.map((e) => e.distinct_id ?? e.properties?.distinct_id))];
const names = (events: SentEvent[]) => events.map((e) => e.event);

beforeAll(installPosthogNetwork);
beforeEach(() => {
  resetPosthogNetwork();
  writeConsent('all');
});
afterEach(() => {
  clearConsent();
  stopWebAnalytics();
  vi.unstubAllEnvs();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the page opens without a session', () => {
  it('after a visit with an account (logged out elsewhere, or the session expired): nothing goes to that account', async () => {
    await earlierVisit(FORMER);
    await openPage(null);
    const events = await rideAndLeave();
    expect(names(events)).toEqual(expect.arrayContaining(['$pageview', 'ride_requested', '$pageleave']));
    expect(JSON.stringify(events)).not.toContain('former');
    expect(ids(events)).toHaveLength(1);
  });

  it('after an anonymous visit: it is still the same anonymous visitor', async () => {
    const anonymous = await earlierVisit(null);
    await openPage(null);
    expect(ids(await rideAndLeave())).toEqual([anonymous]);
  });
});

describe('the page does not know the session yet', () => {
  it('nothing is sent, and then everything belongs to the account that is signed in', async () => {
    await earlierVisit(FORMER);
    await openPage(null, true);
    await act(() => pass(10_000));
    expect(sent).toEqual([]);
    await setSession({ user: CURRENT, isLoading: false });
    const events = await rideAndLeave();
    expect(names(events)).toEqual(expect.arrayContaining(['$pageview', 'ride_requested', '$pageleave']));
    expect(ids(events)).toEqual([CURRENT.id]);
    expect(JSON.stringify(events)).not.toContain('former');
  });

  it('closing the page before it knows sends nothing', async () => {
    await earlierVisit(FORMER);
    await openPage(null, true);
    expect(await rideAndLeave()).toEqual([]);
  });
});

describe('the session changes with the page open', () => {
  it('logs out, here or in another tab: what comes next belongs to nobody', async () => {
    await openPage(FORMER);
    await act(() => pass(5000));
    sent.length = 0;
    await setSession({ user: null, isLoading: false });
    const events = await rideAndLeave();
    expect(names(events)).toContain('ride_requested');
    expect(JSON.stringify(events)).not.toContain('former');
  });

  it('account A and then account B: nothing of B carries A', async () => {
    await openPage(FORMER);
    await act(() => pass(5000));
    sent.length = 0;
    await setSession({ user: CURRENT, isLoading: false });
    const events = await rideAndLeave();
    expect(names(events)).toContain('ride_requested');
    expect(ids(events)).toEqual([CURRENT.id]);
    expect(JSON.stringify(events)).not.toContain('former');
  });

  it('the same account comes back: its events are still its own', async () => {
    await earlierVisit(CURRENT);
    await openPage(CURRENT);
    expect(ids(await rideAndLeave())).toEqual([CURRENT.id]);
  });
});
