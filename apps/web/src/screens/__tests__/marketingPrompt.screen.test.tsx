// ============================================================
// The question about news on the web (TG-18, point 12), like the rider app's
// MarketingConsentSheet: once per account and browser session, only to an
// account whose marketing_opt_in is null, never over the cookie banner nor
// during a ride, and saved with source 'prompt'.
// ============================================================

import { act, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const auth = vi.hoisted(() => ({ user: null as null | { id: string }, isLoading: false }));
const route = vi.hoisted(() => ({ pathname: '/book' }));

vi.mock('@/app/providers', () => ({ useAuth: () => auth }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

import { MARKETING_PROMPT_DELAY_MS, MarketingConsentPrompt, resetMarketingPromptForTests } from '@/components/MarketingConsentPrompt';
import { CONSENT_STORAGE_KEY } from '@/lib/cookieConsent';

const TITLE = tr('profile.marketing_prompt_title');

let backend: FakeSupabase;
let optIn: boolean | null | undefined;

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
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/users', (req) => {
    const row: Record<string, unknown> = { id: USER, full_name: 'Ana', phone: '+5355512345' };
    if (optIn !== undefined) row.marketing_opt_in = optIn;
    if (req.method === 'PATCH') return json({ ...row, ...(req.body as object) });
    return restRowsResponse(req, [row]);
  });
});

async function openAndWait() {
  await renderScreen(MarketingConsentPrompt);
  await advance(MARKETING_PROMPT_DELAY_MS + 10);
  await advance(10);
}

describe('web: the question about news', () => {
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
    await openAndWait();
    await press(getButton(tr('profile.marketing_prompt_later')));
    expect(screenText()).not.toContain(TITLE);
    expect(updates()).toHaveLength(0);
    route.pathname = '/profile';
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

  it.each(['/track/abc', '/chat/abc', '/login', '/'])('not on %s', async (path) => {
    route.pathname = path;
    await openAndWait();
    expect(screenText()).not.toContain(TITLE);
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
