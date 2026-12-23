// ============================================================
// The question about news on the web (TG-18, point 12), like the rider app's
// MarketingConsentSheet: once per account and browser session, only to an
// account whose marketing_opt_in is null, never over the cookie banner nor
// during a ride, and saved with source 'prompt'.
// ============================================================

import { act, useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const auth = vi.hoisted(() => ({ user: null as null | { id: string }, isLoading: false }));
const route = vi.hoisted(() => ({ pathname: '/book' }));

vi.mock('@/app/providers', () => ({ useAuth: () => auth }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname, useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import { MARKETING_PROMPT_DELAY_MS, MarketingConsentPrompt, resetMarketingPromptForTests } from '@/components/MarketingConsentPrompt';
import { CONSENT_STORAGE_KEY } from '@/lib/cookieConsent';
import { CookieConsent } from '@/components/CookieConsent';

const TITLE = tr('profile.marketing_prompt_title');

let backend: FakeSupabase;
let optIn: boolean | null | undefined;
let activeRide: Record<string, unknown> | null;
let rideLookupFails: boolean;

function rideRow(status: string, scheduledOffsetMs?: number): Record<string, unknown> {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    customer_id: USER,
    status,
    created_at: new Date().toISOString(),
    is_scheduled: scheduledOffsetMs !== undefined,
    scheduled_at: scheduledOffsetMs === undefined ? null : new Date(Date.now() + scheduledOffsetMs).toISOString(),
    pickup_lat: 23.135,
    pickup_lng: -82.359,
    dropoff_lat: 23.14,
    dropoff_lng: -82.36,
  };
}

function cookiesAnswered() {
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: 1, choice: 'essential', at: '2026-12-12T00:00:00.000Z' }));
}

const updates = () =>
  backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/users')).map((r) => r.body as Record<string, unknown>);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  resetMarketingPromptForTests();
  cookiesAnswered();
  auth.user = { id: USER };
  auth.isLoading = false;
  route.pathname = '/book';
  optIn = null;
  activeRide = null;
  rideLookupFails = false;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/users', (req) => {
    const row: Record<string, unknown> = { id: USER, full_name: 'Ana', phone: '+5355512345' };
    if (optIn !== undefined) row.marketing_opt_in = optIn;
    if (req.method === 'PATCH') return json({ ...row, ...(req.body as object) });
    return restRowsResponse(req, [row]);
  });
  backend.onPath('/rest/v1/rides', (req) => {
    if (rideLookupFails) return json({ code: 'XX000', message: 'Ride lookup unavailable' }, { status: 500 });
    return restRowsResponse(req, activeRide ? [activeRide] : []);
  });
});

async function openAndWait() {
  const screen = await renderScreen(MarketingConsentPrompt);
  await advance(MARKETING_PROMPT_DELAY_MS + 10);
  await advance(10);
  return screen;
}

describe('web: the question about news', { timeout: 30_000 }, () => {
  it('asks an account that was never asked, and saves the answer as prompt', async () => {
    await openAndWait();
    expect(screenText()).toContain(TITLE);
    await press(getButton(tr('profile.marketing_prompt_yes')));
    await advance(10);
    expect(updates()).toEqual([{ marketing_opt_in: true, marketing_opt_in_source: 'prompt' }]);
    expect(screenText()).not.toContain(TITLE);
  });

  it('"No, gracias" is an answer too', async () => {
    await openAndWait();
    await press(getButton(tr('profile.marketing_prompt_no')));
    await advance(10);
    expect(updates()).toEqual([{ marketing_opt_in: false, marketing_opt_in_source: 'prompt' }]);
  });

  it.each([true, false])('does not ask an account that already answered %s', async (answered) => {
    optIn = answered;
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  it('does not ask when the database has no such column (undefined)', async () => {
    optIn = undefined;
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  it('"Ahora no" saves nothing and does not ask again in this session', async () => {
    const screen = await openAndWait();
    await press(getButton(tr('profile.marketing_prompt_later')));
    expect(screenText()).not.toContain(TITLE);
    expect(updates()).toHaveLength(0);
    await screen.unmount();
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  it('a new session asks again after "Ahora no"', async () => {
    await openAndWait();
    await press(getButton(tr('profile.marketing_prompt_later')));
    sessionStorage.clear();
    resetMarketingPromptForTests();
    await openAndWait();
    expect(screenText()).toContain(TITLE);
  });

  it('never over the cookie banner', async () => {
    localStorage.clear();
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  it.each(['/rides', '/wallet', '/profile', '/notifications', '/book/extra', '/track/abc', '/chat/abc', '/login', '/'])('not on %s', async (path) => {
    route.pathname = path;
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  it.each([
    ['searching', undefined],
    ['in_progress', undefined],
    ['searching', -2 * 60 * 60 * 1000],
  ] as const)('does not ask with a live %s ride (schedule offset %s), but asks on the next visit without it', async (status, offset) => {
    activeRide = rideRow(status, offset);
    const screen = await openAndWait();
    expect(screenText()).not.toContain(TITLE);
    expect(updates()).toHaveLength(0);
    await screen.unmount();
    activeRide = null;
    await openAndWait();
    expect(screenText()).toContain(TITLE);
  });

  it('asks with a searching ride scheduled for two hours later', async () => {
    activeRide = rideRow('searching', 2 * 60 * 60 * 1000);
    await openAndWait();
    expect(screenText()).toContain(TITLE);
  });

  it('does not suppress the question for a ride belonging to another account', async () => {
    activeRide = { ...rideRow('in_progress'), customer_id: OTHER };
    await openAndWait();
    expect(screenText()).toContain(TITLE);
  });

  it('does not ask if the ride lookup fails, but asks on a later visit when it succeeds', async () => {
    rideLookupFails = true;
    const screen = await openAndWait();
    expect(screenText()).not.toContain(TITLE);
    expect(updates()).toHaveLength(0);
    await screen.unmount();
    rideLookupFails = false;
    await openAndWait();
    expect(screenText()).toContain(TITLE);
  });

  it('B2: filters live rides before limiting the real rides query', async () => {
    const checkedAt = new Date(Date.now() + MARKETING_PROMPT_DELAY_MS).toISOString();
    await openAndWait();
    const requests = backend.requests.filter((req) => req.path.startsWith('/rest/v1/rides'));
    expect(requests).toHaveLength(1);
    const query = new URL(requests[0]!.path, 'https://screen.test').searchParams;
    expect(requests[0]!.method).toBe('GET');
    expect(query.get('select')).toBe('id,customer_id,status,is_scheduled,scheduled_notified,scheduled_at');
    expect(query.get('customer_id')).toBe(`eq.${USER}`);
    expect(query.get('status')).toBe('in.(searching,accepted,driver_en_route,arrived_at_pickup,in_progress,arrived_at_destination)');
    expect(query.get('or')).toBe(`(status.neq.searching,is_scheduled.is.null,is_scheduled.eq.false,scheduled_notified.is.true,and(scheduled_notified.is.null,or(scheduled_at.is.null,scheduled_at.lte.${checkedAt})))`);
    expect(query.get('limit')).toBe('1');
  });

  it('closes an open question when navigating from /book to the ride', async () => {
    let rerender: () => void = () => {};
    function Host() {
      const [, set] = useState(0);
      rerender = () => set((n) => n + 1);
      return <MarketingConsentPrompt />;
    }
    await renderScreen(Host);
    await advance(MARKETING_PROMPT_DELAY_MS + 10);
    await advance(10);
    expect(screenText()).toContain(TITLE);
    route.pathname = '/track/abc';
    await act(async () => rerender());
    expect(screenText()).not.toContain(TITLE);
  });

  it('B1: leaving /book dismisses the question for the session, including a return with a live ride', async () => {
    let rerender: () => void = () => {};
    function Host() {
      const [, set] = useState(0);
      rerender = () => set((n) => n + 1);
      return <MarketingConsentPrompt />;
    }
    await renderScreen(Host);
    await advance(MARKETING_PROMPT_DELAY_MS + 10);
    expect(screenText()).toContain(TITLE);
    route.pathname = '/track/abc';
    await act(async () => rerender());
    expect(screenText()).not.toContain(TITLE);
    activeRide = rideRow('in_progress');
    route.pathname = '/book';
    await act(async () => rerender());
    await advance(MARKETING_PROMPT_DELAY_MS + 10);
    expect(screenText()).not.toContain(TITLE);
  });

  it('B2: a newer future booking cannot mask an older ride in progress', async () => {
    const future = rideRow('searching', 2 * 60 * 60 * 1000);
    const live: Record<string, unknown> = { ...rideRow('in_progress'), id: OTHER, created_at: new Date(Date.now() - 60_000).toISOString() };
    backend.onPath('/rest/v1/rides', (req) => {
      const query = new URL(req.path, 'https://screen.test').searchParams;
      let rows = [future, live]; // Newest first, as getActiveRide orders them.
      const eligibleAt = query.get('or')?.match(/scheduled_at\.lte\.([^,)]+)/)?.[1];
      if (eligibleAt) {
        // Model the eligibility filter before PostgREST applies LIMIT.
        rows = rows.filter((row) => row.status !== 'searching' || !row.is_scheduled || !row.scheduled_at ||
          Date.parse(String(row.scheduled_at)) <= Date.parse(eligibleAt));
      }
      const limit = query.get('limit');
      if (limit) rows = rows.slice(0, Number(limit));
      return restRowsResponse(req, rows);
    });
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  // TG-90: 00740 opens the search of a scheduled ride 20 minutes before its hour. Until the hour,
  // scheduled_at is still ahead, so a filter by the hour alone left that live search out and the
  // question came up over it. The fake applies the or= filter as PostgREST reads it.
  it('does not ask while the search of a scheduled ride is open before its hour', async () => {
    const opened: Record<string, unknown> = { ...rideRow('searching', 15 * 60 * 1000), scheduled_notified: true };
    const value = (row: Record<string, unknown>, column: string) => row[column] ?? null;
    const test = (row: Record<string, unknown>, cond: string): boolean => {
      const nested = /^(and|or)\((.*)\)$/.exec(cond);
      if (nested) {
        const parts: string[] = [];
        let depth = 0;
        let part = '';
        for (const ch of nested[2]!) {
          if (ch === ',' && depth === 0) { parts.push(part); part = ''; continue; }
          if (ch === '(') depth++;
          if (ch === ')') depth--;
          part += ch;
        }
        parts.push(part);
        return nested[1] === 'and' ? parts.every((p) => test(row, p)) : parts.some((p) => test(row, p));
      }
      const [column, op, ...rest] = cond.split('.');
      const operand = rest.join('.');
      const v = value(row, column!);
      if (op === 'is') return operand === 'null' ? v === null : String(v) === operand;
      if (op === 'eq') return String(v) === operand;
      if (op === 'neq') return String(v) !== operand;
      if (op === 'lte') return v !== null && Date.parse(String(v)) <= Date.parse(operand);
      throw new Error(`the fake does not read ${cond}`);
    };
    backend.onPath('/rest/v1/rides', (req) => {
      const or = new URL(req.path, 'https://screen.test').searchParams.get('or');
      return restRowsResponse(req, [opened].filter((row) => !or || test(row, `or${or}`)));
    });
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
  });

  it('R3: hides the open question when another tab removes the cookie answer', async () => {
    await renderScreen(() => <><CookieConsent /><MarketingConsentPrompt /></>);
    await advance(MARKETING_PROMPT_DELAY_MS + 10);
    expect(screenText()).toContain(TITLE);
    const cookieBanner = () => document.querySelector(`[aria-label="${tr('cookie_consent.label', { ns: 'web' })}"]`);
    expect(cookieBanner()).toBeNull();
    await act(async () => {
      localStorage.removeItem(CONSENT_STORAGE_KEY);
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_STORAGE_KEY, newValue: null }));
    });
    expect(screenText()).not.toContain(TITLE);
    expect(cookieBanner()).not.toBeNull();
  });

  it('closes when another account signs in', async () => {
    let rerender: () => void = () => {};
    function Host() {
      const [, set] = useState(0);
      rerender = () => set((n) => n + 1);
      return <MarketingConsentPrompt />;
    }
    await renderScreen(Host);
    await advance(MARKETING_PROMPT_DELAY_MS + 10);
    await advance(10);
    expect(screenText()).toContain(TITLE);
    auth.user = { id: OTHER };
    optIn = true;
    await act(async () => rerender());
    await advance(10);
    expect(screenText()).not.toContain(TITLE);
  });
});
