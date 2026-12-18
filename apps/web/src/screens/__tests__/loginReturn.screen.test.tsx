// ============================================================
// Signing in without losing the destination (TG-130).
//
// Pages that need a session sent people to a bare /login, and everyone ended in
// /book: someone who opened a gift link, a ride or a support ticket had to find
// it again. The real session provider runs here, with its profile guard.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useMemo, type ComponentType, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  rateLimitedResponse,
  restRowsResponse,
  smsSentResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: {} as Record<string, string>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => navigation.params,
  // The same object while the query is the same, as in Next: pages have it in their effects.
  useSearchParams: () => {
    const { search } = window.location;
    return useMemo(() => new URLSearchParams(search), [search]);
  },
  usePathname: () => window.location.pathname,
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

vi.mock('@/lib/webDevice', () => ({ registerWebLoginDevice: vi.fn() }));

import { I18nProvider } from '@/app/providers';
import AuthCallbackPage from '@/app/auth/callback/page';
import ClientWalletBridge from '@/app/app/client/wallet/page';
import DriverWalletBridge from '@/app/app/driver/wallet/page';
import ChatPage from '@/app/chat/[rideId]/page';
import CompleteProfilePage from '@/app/complete-profile/page';
import DriverProfilePage from '@/app/driver-profile/[userId]/page';
import GiftLanding from '@/app/gift/[code]/page';
import LoginPage from '@/app/login/page';
import NotificationsPage from '@/app/notifications/page';
import ProfileLayout from '@/app/profile/layout';
import RidesPage from '@/app/rides/page';
import RidePage from '@/app/rides/[id]/page';
import DisputePage from '@/app/rides/[id]/dispute/page';
import LostItemPage from '@/app/rides/[id]/lost-item/page';
import TicketPage from '@/app/support/[ticketId]/page';
import TrackPage from '@/app/track/[id]/page';
import VerifyPhonePage from '@/app/verify-phone/page';
import WalletPage from '@/app/wallet/page';
import WalletGiftPage from '@/app/wallet/gift/page';
import ReceiptsPage from '@/app/wallet/receipts/page';

const ID = '11111111-1111-4111-8111-111111111111';
const KEY = 'tricigo_return_to';
const SEND = 'Enviar código';
// They only leave the site after the browser resolves their dots.
const LEAVES_LATER = ['/a/..//evil.example', '/.//evil.example', '/%2e//evil.example?a=1#b'];
const LOGIN_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
const VERIFY_FIELD = '5XXXXXXX o 6XXXXXXX';

interface Profile { id: string; full_name: string | null; phone: string | null }

let backend: FakeSupabase;
let profile: Profile;

beforeEach(() => {
  backend = installFakeSupabase();
  // The last handler that matches answers, so the general one goes first.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  profile = { id: ID, full_name: 'Ana López', phone: '+5350000001' };
  backend.onPath('/rest/v1/users', (req) => {
    if (req.method === 'PATCH') profile = { ...profile, ...(req.body as Partial<Profile>) };
    return restRowsResponse(req, [profile]);
  });
  sessionStorage.clear();
  navigation.params = {};
});

afterEach(() => window.history.replaceState(null, '', '/'));

async function open(url: string, Page: ComponentType<never>) {
  window.history.replaceState(null, '', url);
  const Screen = Page as ComponentType;
  await renderScreen(() => <I18nProvider><Screen /></I18nProvider>);
}

async function went(method: 'push' | 'replace', href: string) {
  await waitFor(() => expect(navigation.router[method]).toHaveBeenCalledWith(href), 3000);
}

/** Every place the router was sent to. */
const destinations = () => [...navigation.router.replace.mock.calls, ...navigation.router.push.mock.calls].map(([href]) => href);

describe('a page that needs a session keeps its path and query for after the login', () => {
  it.each<[string, ComponentType<never>, string]>([
    ['/rides', RidesPage, '/login?return=/rides'],
    [`/track/${ID}`, TrackPage, `/login?return=/track/${ID}`],
    [`/support/${ID}`, TicketPage, `/login?return=/support/${ID}`],
    [`/driver-profile/${ID}?rideId=7`, DriverProfilePage, `/login?return=/driver-profile/${ID}%3FrideId%3D7`],
    ['/wallet?intent=abc', WalletPage, '/login?return=/wallet%3Fintent%3Dabc'],
    ['/wallet/gift?code=ANA12345', WalletGiftPage, '/login?return=/wallet/gift%3Fcode%3DANA12345'],
    ['/wallet/receipts', ReceiptsPage, '/login?return=/wallet/receipts'],
    ['/notifications', NotificationsPage, '/login?return=/notifications'],
    [`/chat/${ID}`, ChatPage, `/login?return=/chat/${ID}`],
    [`/rides/${ID}`, RidePage, `/login?return=/rides/${ID}`],
    [`/rides/${ID}/dispute`, DisputePage, `/login?return=/rides/${ID}/dispute`],
    [`/rides/${ID}/lost-item`, LostItemPage, `/login?return=/rides/${ID}/lost-item`],
    ['/profile/safety', ProfileLayout as ComponentType<never>, '/login?return=/profile/safety'],
  ])('%s', async (url, Page, login) => {
    navigation.params = { id: ID, rideId: ID, ticketId: ID, userId: ID };
    await open(url, Page);
    await went('replace', login);
    expect(destinations()).not.toContain('/login');
  });

  it('the links that only forward carry their code or payment to such a page', async () => {
    navigation.params = { code: 'ANA12345' };
    await open('/gift/ANA12345', GiftLanding);
    await went('replace', '/wallet/gift?code=ANA12345');
    await open('/app/client/wallet?intent=abc', ClientWalletBridge);
    await open('/app/driver/wallet?intent=abc', DriverWalletBridge);
    expect(navigation.router.replace.mock.calls.filter(([href]) => href === '/wallet?intent=abc')).toHaveLength(2);
  });

  it('no page goes to a bare /login on its own', () => {
    const app = join(__dirname, '..', '..', 'app');
    const bare = (readdirSync(app, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => /router\.(replace|push)\('\/login'\)/.test(readFileSync(join(app, file), 'utf8')));
    expect(bare).toEqual([]);
  });
});

describe('/login', () => {
  async function signInWithCode(phone = '+5350000001') {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    // The session reaches the provider before the page has read the profile.
    backend.onFunction('verify-otp', async () => {
      await backend.signIn({ id: ID, phone: '+5350000001' });
      const { data } = await backend.client.auth.getSession();
      return json({ success: true, session: data.session });
    });
    await typeInto(getField(LOGIN_FIELD), phone);
    await press(getButton(SEND));
    await typeInto(getField('000000'), '123456');
  }

  it('after the code it goes to the gift, and never to /book', async () => {
    await open('/login?return=/wallet/gift%3Fcode%3DANA12345', LoginPage);
    await signInWithCode();
    await went('push', '/wallet/gift?code=ANA12345');
    expect(destinations()).toEqual(['/wallet/gift?code=ANA12345']);
  });

  it.each(LEAVES_LATER)('with %s in the link, the end is /book', async (value) => {
    await open(`/login?return=${encodeURIComponent(value)}`, LoginPage);
    await signInWithCode();
    await went('push', '/book');
    expect(destinations()).toEqual(['/book']);
  });

  it.each(LEAVES_LATER)('with %s kept through a canceled Google sign-in, the end is /book', async (value) => {
    sessionStorage.setItem(KEY, value);
    await open('/login?error=oauth', LoginPage);
    await signInWithCode();
    await went('push', '/book');
    expect(destinations()).toEqual(['/book']);
  });

  it('a new account goes to its profile first, with the destination kept', async () => {
    profile.full_name = null;
    await open('/login?return=/rides', LoginPage);
    await signInWithCode();
    await went('push', '/complete-profile');
    expect(destinations()).toEqual(['/complete-profile']);
    expect(sessionStorage.getItem(KEY)).toBe('/rides');
  });

  it('opened on its own, it forgets the destination of an earlier visit', async () => {
    sessionStorage.setItem(KEY, '/rides');
    await open('/login', LoginPage);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(screenText()).toContain(tr('auth.subtitle'));
  });

  it('after a canceled Google sign-in it still knows the destination', async () => {
    sessionStorage.setItem(KEY, '/empresas/registro');
    await open('/login?error=oauth', LoginPage);
    expect(sessionStorage.getItem(KEY)).toBe('/empresas/registro');
    expect(screenText()).toContain(tr('auth.subtitle_business'));
  });

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', '/login?return=/rides', '/verify-phone', ...LEAVES_LATER])(
    'does not keep %s as a destination',
    async (value) => {
      await open(`/login?return=${encodeURIComponent(value)}`, LoginPage);
      expect(sessionStorage.getItem(KEY)).toBeNull();
    },
  );

  it.each([
    ['/book', 'auth.subtitle'],
    ['/empresas/registro', 'auth.subtitle_business'],
    ['/wallet/gift?code=A', 'auth.subtitle_gift'],
    ['/wallet?intent=a', 'auth.subtitle_wallet'],
    ['/track/1', 'auth.subtitle_rides'],
    ['/support/1', 'auth.subtitle_support'],
    ['/profile/safety', 'auth.subtitle_continue'],
  ])('coming from %s, the subtitle says what the person signs in for', async (from, key) => {
    await open(`/login?return=${encodeURIComponent(from)}`, LoginPage);
    expect(screenText()).toContain(tr(key));
  });

  it('a number from another country gets its code and signs in', async () => {
    await open('/login', LoginPage);
    expect(screenText()).toContain(tr('auth.phone_abroad_login_hint'));
    await signInWithCode('+34 612 345 678');
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+34612345678' }]);
    expect(backend.calls('verify-otp')[0]!.body).toMatchObject({ phone: '+34612345678', code: '123456' });
    await went('push', '/book');
  });

  // Without its country code, after the +53 the field starts with, and one the database reads as Cuban.
  it.each(['612345678', '+5334612345678', '+51234567'])('%s is not sent, and the page says how to write it', async (typed) => {
    await open('/login', LoginPage);
    await typeInto(getField(LOGIN_FIELD), typed);
    expect(isDisabled(getButton(SEND))).toBe(false);
    await press(getButton(SEND));
    expect(screenText()).toContain(tr('errors.contact_phone_invalid'));
    expect(backend.calls('send-sms-otp')).toHaveLength(0);
  });

  it("with the day's codes for other countries used up, it says so and stays on the number", async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(5 * 3600, 'foreign_daily_cap'));
    await open('/login', LoginPage);
    await typeInto(getField(LOGIN_FIELD), '+34612345678');
    await press(getButton(SEND));
    const message = tr('auth.foreign_codes_used_up_hours', { count: 5 });
    expect(screenText()).toContain(message);

    // A code from before, if there was one, can still be typed.
    await press(getButton(tr('auth.have_code_enter_it')));
    expect(screenText()).toContain(tr('auth.otp_subtitle_existing_code', { phone: '+34 61 234 5678' }));
    await press(getButton(new RegExp(tr('auth.change_number'))));

    await typeInto(getField(LOGIN_FIELD), '+5350000001');
    expect(screenText()).not.toContain(message);
    expect(queryAllButtons(tr('auth.have_code_enter_it'))).toHaveLength(0);
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(screenText()).toContain(tr('auth.otp_sent_to'));
  });
});

describe('/auth/callback', () => {
  it('without a session it goes back to a login that remembers', async () => {
    vi.useFakeTimers();
    try {
      sessionStorage.setItem(KEY, '/rides');
      await open('/auth/callback', AuthCallbackPage);
      await vi.advanceTimersByTimeAsync(5000);
      expect(navigation.router.replace).toHaveBeenCalledWith('/login?return=/rides');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a Google account without a phone confirms it first, with the destination kept', async () => {
    profile.phone = null;
    sessionStorage.setItem(KEY, '/rides');
    await backend.signIn({ id: ID, email: 'ana@example.com' });
    await open('/auth/callback', AuthCallbackPage);
    await went('replace', '/verify-phone');
    expect(sessionStorage.getItem(KEY)).toBe('/rides');
  });
});

describe('/complete-profile', () => {
  beforeEach(() => {
    profile.full_name = null;
    sessionStorage.setItem(KEY, '/wallet/gift?code=ANA12345');
  });

  async function saveName() {
    await backend.signIn({ id: ID });
    await open('/complete-profile', CompleteProfilePage);
    await typeInto(getField(tr('profile.name_placeholder')), 'Ana López');
    await press(getButton('Continuar'));
  }

  it('ends where the person was going', async () => {
    await saveName();
    await went('push', '/wallet/gift?code=ANA12345');
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('an account without a phone confirms it first, with the destination kept', async () => {
    profile.phone = null;
    await saveName();
    await went('push', '/verify-phone');
    expect(sessionStorage.getItem(KEY)).toBe('/wallet/gift?code=ANA12345');
  });
});

describe('/verify-phone', () => {
  it.each<[string | null, string]>([
    [null, '/book'],
    ['/rides', '/rides'],
    ...LEAVES_LATER.map((value): [string, string] => [value, '/book']),
  ])('with the phone already confirmed and the destination %s it goes to %s, without the form', async (kept, target) => {
    if (kept) sessionStorage.setItem(KEY, kept);
    await backend.signIn({ id: ID, phone: '+5350000001' });
    await open('/verify-phone', VerifyPhonePage);
    await went('replace', target);
    expect(destinations()).toEqual([target]);
    expect(queryAllButtons(SEND)).toHaveLength(0);
  });

  it('+53 stays out of the field, also when the number is pasted with it, and the end is the destination', async () => {
    profile.phone = null;
    sessionStorage.setItem(KEY, '/rides');
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    backend.onFunction('link-phone', () => json({ success: true }));
    await backend.signIn({ id: ID, email: 'ana@example.com' });
    await open('/verify-phone', VerifyPhonePage);
    const field = await waitFor(() => getField(VERIFY_FIELD));
    expect(field.value).toBe('');
    expect(screenText()).toContain('+53');

    await typeInto(field, '+53 50000001');
    expect(field.value).toBe('50000001');
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    await typeInto(getField('000000'), '123456');
    await went('push', '/rides');
  });

  it('confirms and saves a number from another country', async () => {
    profile.phone = null;
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    backend.onFunction('link-phone', () => json({ success: true }));
    await backend.signIn({ id: ID, email: 'ana@example.com' });
    await open('/verify-phone', VerifyPhonePage);
    const field = await waitFor(() => getField(VERIFY_FIELD));

    await press(getButton(tr('auth.phone_use_abroad')));
    expect(field.value).toBe('+');
    expect(screenText()).not.toContain('+53');
    expect(screenText()).toContain(tr('auth.phone_abroad_hint'));

    await typeInto(field, '+34 612 345 678');
    await press(getButton(SEND));
    await typeInto(getField('000000'), '123456');
    await went('push', '/book');
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+34612345678' }]);
    expect(backend.calls('link-phone').map((c) => c.body)).toEqual([{ phone: '+34612345678', code: '123456' }]);
    expect(profile.phone).toBe('+34612345678');
  });

  it('after a 429 it says the wait, and offers a code that already arrived and a Cuban mobile', async () => {
    profile.phone = null;
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(2 * 3600, 'foreign_daily_cap'));
    await backend.signIn({ id: ID, email: 'ana@example.com' });
    await open('/verify-phone', VerifyPhonePage);
    const field = await waitFor(() => getField(VERIFY_FIELD));
    await typeInto(field, '+34612345678');
    await press(getButton(SEND));
    const message = tr('auth.foreign_codes_used_up_hours', { count: 2 });
    expect(screenText()).toContain(message);
    expect(queryAllButtons(tr('auth.have_code_enter_it'))).toHaveLength(1);

    await press(getButton(tr('auth.phone_use_cuban')));
    expect(field.value).toBe('');
    expect(screenText()).not.toContain(message);
    expect(queryAllButtons(tr('auth.have_code_enter_it'))).toHaveLength(0);
  });
});

describe('the session guard', () => {
  it('keeps the page it takes an unfinished account away from', async () => {
    profile.phone = null;
    await backend.signIn({ id: ID, email: 'ana@example.com' });
    await open('/wallet/gift?code=ANA12345', (() => <p>page</p>) as ComponentType<never>);
    await went('replace', '/verify-phone');
    expect(sessionStorage.getItem(KEY)).toBe('/wallet/gift?code=ANA12345');
  });
});
