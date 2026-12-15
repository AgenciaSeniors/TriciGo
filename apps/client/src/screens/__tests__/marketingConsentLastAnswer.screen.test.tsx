// ============================================================
// TG-74: the person's last answer about marketing always wins.
//
// The sign-up answer is kept on the phone and sent again when the profile here
// still says "never asked". That profile can be old: the person may have said
// the opposite later, in Settings or in another app. The server below applies
// the filter of the write, as PostgREST does, so a resend that does not ask for
// an empty consent does replace the later answer and fails these tests.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { rememberMarketingAnswer } from '@/lib/marketingAnswer';
import { MarketingConsentSheet } from '@/components/MarketingConsentSheet';

interface Consent {
  marketing_opt_in: boolean | null;
  marketing_opt_in_source: string | null;
}

const NEVER_ASKED: Consent = { marketing_opt_in: null, marketing_opt_in_source: null };

/** The sheet makes one attempt per account and process: every case has its own. */
let accounts = 0;
function newRider() {
  accounts += 1;
  return {
    id: `11111111-1111-4111-8111-${String(accounts).padStart(12, '0')}`,
    phone: `+535000${String(accounts).padStart(4, '0')}`,
    full_name: 'Pasajera Prueba',
    role: 'customer',
    level: 'bronce',
    is_active: true,
    email: null,
    avatar_url: null,
  };
}

let backend: FakeSupabase;

/** users on the server: a PATCH changes the row only if it passes the filters of the URL. */
function serveUser(rider: ReturnType<typeof newRider>, consent: Consent, beforeWrite?: (row: Consent) => void) {
  const row = { ...rider, ...consent };
  backend.onPath('/rest/v1/users', (req) => {
    const query = new URL(req.path, 'https://x.test').searchParams;
    if (query.get('id') !== `eq.${rider.id}`) return emptyRestResponse(req);
    if (req.method !== 'PATCH') return restRowsResponse(req, [row]);
    beforeWrite?.(row);
    if (query.get('marketing_opt_in') === 'is.null' && row.marketing_opt_in !== null) return emptyRestResponse(req);
    Object.assign(row, req.body);
    return restRowsResponse(req, [row]);
  });
  return row;
}

async function signInWithOldProfile(rider: ReturnType<typeof newRider>) {
  useAuthStore.getState().setUser({ ...rider, ...NEVER_ASKED } as never);
  await backend.signIn(rider);
}

const resends = () => backend.requests.filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/users'));
const here = () => useAuthStore.getState().user?.marketing_opt_in;

// isPushSheetDue reads the phone's calendar day: at 00:30 "an hour ago" is yesterday and the
// push sheet would be due again, hiding this one. A fixed midday keeps the stamp on the same
// day whatever time the suite runs (CI failed every night between 00:00 and 01:00 UTC).
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // The push sheet was answered an hour ago, so it does not own this session.
  await AsyncStorage.setItem('@tricigo/notification_prompt_last_shown', String(Date.now() - 60 * 60 * 1000));
});

describe('the last answer about marketing wins', () => {
  it.each([
    { signup: true, later: false },
    { signup: false, later: true },
  ])('sign-up $signup, Settings $later: the server keeps $later and the profile here takes it', async ({ signup, later }) => {
    const rider = newRider();
    const row = serveUser(rider, { marketing_opt_in: later, marketing_opt_in_source: 'settings' });
    await rememberMarketingAnswer(rider.id, signup);
    await signInWithOldProfile(rider);

    await renderScreen(MarketingConsentSheet);
    await waitFor(() => expect(resends()).toHaveLength(1), 10000);
    await waitFor(() => expect(here()).toBe(later));

    expect(row).toMatchObject({ marketing_opt_in: later, marketing_opt_in_source: 'settings' });
    expect(screenText()).not.toContain(tr('profile.marketing_prompt_title'));
  }, 20000);

  it('a refusal that arrives while the old "yes" is on its way stays', async () => {
    const rider = newRider();
    const row = serveUser(rider, NEVER_ASKED, (r) => {
      Object.assign(r, { marketing_opt_in: false, marketing_opt_in_source: 'settings' });
    });
    await rememberMarketingAnswer(rider.id, true);
    await signInWithOldProfile(rider);

    await renderScreen(MarketingConsentSheet);
    await waitFor(() => expect(here()).toBe(false), 10000);

    expect(row).toMatchObject({ marketing_opt_in: false, marketing_opt_in_source: 'settings' });
  }, 20000);

  it('a refusal made here while the answer comes back is not painted over', async () => {
    const rider = newRider();
    const row = serveUser(rider, NEVER_ASKED);
    const answer = vi.fn();
    const fromServer = { ...rider, marketing_opt_in: true, marketing_opt_in_source: 'signup' };
    let release = () => {};
    backend.onPath('/rest/v1/users', async (req) => {
      answer();
      await new Promise<void>((resolve) => { release = resolve; });
      return restRowsResponse(req, [fromServer]);
    });
    await rememberMarketingAnswer(rider.id, true);
    await signInWithOldProfile(rider);

    await renderScreen(MarketingConsentSheet);
    await waitFor(() => expect(answer).toHaveBeenCalled(), 10000);
    useAuthStore.getState().setUser({ ...row, marketing_opt_in: false, marketing_opt_in_source: 'settings' } as never);
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(here()).toBe(false);
  }, 20000);

  it('an answer that never reached the server still arrives', async () => {
    const rider = newRider();
    const row = serveUser(rider, NEVER_ASKED);
    await rememberMarketingAnswer(rider.id, true);
    await signInWithOldProfile(rider);

    await renderScreen(MarketingConsentSheet);
    await waitFor(() => expect(here()).toBe(true), 10000);

    expect(row).toMatchObject({ marketing_opt_in: true, marketing_opt_in_source: 'signup' });
  }, 20000);
});

describe('one account does not use up the question of the next', () => {
  it('a read that ends after the first account left does not count', async () => {
    const first = newRider();
    const second = newRider();
    serveUser(first, NEVER_ASKED);
    const realGet = AsyncStorage.getItem;
    let release: (value: string) => void = () => {};
    const reading = vi.fn();
    const slowGet = vi.spyOn(AsyncStorage, 'getItem').mockImplementation((key: string) => {
      if (!key.endsWith(first.id)) return realGet(key);
      reading();
      return new Promise<string>((resolve) => { release = resolve; });
    });
    try {
      await signInWithOldProfile(first);
      const { unmount } = await renderScreen(MarketingConsentSheet);
      await waitFor(() => expect(reading).toHaveBeenCalled(), 10000);
      await unmount();

      await signInWithOldProfile(second);
      release('true');
      await renderScreen(MarketingConsentSheet);
      await waitFor(() => getByText(tr('profile.marketing_prompt_title')), 10000);

      expect(resends()).toHaveLength(0);
    } finally {
      slowGet.mockRestore();
    }
  }, 30000);
});
