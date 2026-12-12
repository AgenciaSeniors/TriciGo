// ============================================================
// What the pages of the code links do with the code, TG-16.
//
// /promo/<code>, /refer/<code> and /gift/<code> pass the code on: to the booking,
// to the sign-up, to the gift. Next gives the page the code encoded, so a link
// with a space at an end passed on "VERANO-20%20", while its share card said
// VERANO-20 (cross-review pr1338-r4, CR-01).
//
// Next's router says here what each page gets. The pictures of the cards are in
// src/__tests__/codeLinkShareRoute.test.ts.
// ============================================================

import { createRequire } from 'node:module';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSupabaseClient, referralService } from '@tricigo/api';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { codeLinkImageText, type CodeLinkKind } from '@/lib/codeLinkShare';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: {} as Record<string, string>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => navigation.params,
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import GiftPage from '@/app/gift/[code]/page';
import PromoPage from '@/app/promo/[code]/page';
import ReferPage from '@/app/refer/[code]/page';

const require = createRequire(import.meta.url);
const { getDynamicParam } = require('next/dist/shared/lib/router/utils/get-dynamic-param.js');
const { getRouteMatcher } = require('next/dist/shared/lib/router/utils/route-matcher.js');
const { getRouteRegex } = require('next/dist/shared/lib/router/utils/route-regex.js');

const PAGES = { promo: PromoPage, refer: ReferPage, gift: GiftPage };
const USER = '0b8f1c2e-1111-4a6b-9c3d-000000000a01';

/** Opens tricigo.com/<kind>/<link> and gives the code its share card shows, or null. */
async function open(kind: CodeLinkKind, link: string, userId: string | null): Promise<string | null> {
  const route = `/${kind}/[code]`;
  const matched = getRouteMatcher(getRouteRegex(route))(`/${kind}/${link}`);
  const code: string = getDynamicParam(matched, 'code', 'd', route, null).value;
  navigation.params = { code };
  const session = userId ? { user: { id: userId } } : null;
  vi.spyOn(getSupabaseClient().auth, 'getSession').mockResolvedValue({ data: { session }, error: null } as never);
  await renderScreen(PAGES[kind]);
  return codeLinkImageText(kind, code).code;
}

/** The query parameter of the address the page went to. */
async function sentTo(path: string, name: string): Promise<string | null> {
  const address = await waitFor(() => {
    expect(navigation.router.replace).toHaveBeenCalledTimes(1);
    return new URL(navigation.router.replace.mock.calls[0]![0] as string, 'https://tricigo.com');
  });
  expect(address.pathname).toBe(path);
  return address.searchParams.get(name);
}

const linkTo = (start: string) =>
  [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')!).find((href) => href.startsWith(start));

beforeEach(() => {
  vi.restoreAllMocks();
  navigation.router.replace.mockReset();
  installFakeSupabase();
  sessionStorage.clear();
});

describe('a code link passes on the code that its card shows', () => {
  it.each(['VERANO-20', '%20VERANO-20%20', 'VERANO-20%20%20'])('/promo/%s', async (link) => {
    expect(await open('promo', link, USER)).toBe('VERANO-20');
    expect(await sentTo('/book', 'promo')).toBe('VERANO-20');
  });

  it.each(['BOLSAS-VEDADO', '%20BOLSAS-VEDADO%20'])('/refer/%s', async (link) => {
    const apply = vi.spyOn(referralService, 'applyInviteCode').mockResolvedValue({ kind: 'source', code: 'BOLSAS-VEDADO', alreadySet: false });
    expect(await open('refer', link, USER)).toBe('BOLSAS-VEDADO');
    await waitFor(() => expect(apply.mock.calls).toEqual([[USER, 'BOLSAS-VEDADO']]));
  });

  it.each(['ZX9021', '%20ZX9021%20'])('/gift/%s', async (link) => {
    expect(await open('gift', link, USER)).toBe('ZX9021');
    expect(await sentTo('/wallet/gift', 'code')).toBe('ZX9021');
  });

  it.each([
    ['promo', 'VERANO-20', 'tricigo_pending_promo'],
    ['refer', 'BOLSAS-VEDADO', 'tricigo_pending_referral'],
  ] as const)('/%s/%%20%s without a session keeps it for after the login, and for the app', async (kind, code, key) => {
    expect(await open(kind, `%20${code}`, null)).toBe(code);
    await waitFor(() => expect(sessionStorage.getItem(key)).toBe(code));
    expect(screenText()).toContain(code);
    expect(screenText()).not.toContain('%20');
    await waitFor(() => expect(linkTo('/login')).toBe(kind === 'refer' ? `/login?ref=${code}` : '/login'));
    expect(linkTo('tricigo://')).toBe(`tricigo://${kind}/${code}`);
  });
});

// "%2520" is a code with the text "%20" in it: another code, and no card shows it.
describe('a code that the card does not show goes on as it is in the link', () => {
  it.each([
    ['%2520VERANO-20%2520', '%20VERANO-20%20'],
    ['CUMPLEA%C3%91OS', 'CUMPLEAÑOS'],
    ['VERANO%2020', 'VERANO 20'],
    ['100%25', '100%'],
  ])('/promo/%s', async (link, code) => {
    expect(await open('promo', link, USER)).toBeNull();
    expect(await sentTo('/book', 'promo')).toBe(code);
  });

  it('/refer/%2520BOLSAS-VEDADO%2520', async () => {
    const apply = vi.spyOn(referralService, 'applyInviteCode').mockRejectedValue(new Error('invalid'));
    expect(await open('refer', '%2520BOLSAS-VEDADO%2520', USER)).toBeNull();
    await waitFor(() => expect(apply.mock.calls).toEqual([[USER, '%20BOLSAS-VEDADO%20']]));
  });

  it('/gift/%2520ZX9021%2520', async () => {
    expect(await open('gift', '%2520ZX9021%2520', USER)).toBeNull();
    expect(await sentTo('/wallet/gift', 'code')).toBe('%20ZX9021%20');
  });

  it.each([
    ['promo', '/login', 'tricigo://promo/A%26B%2FC%3Fx%3D1'],
    ['refer', '/login?ref=A%26B%2FC%3FX%3D1', 'tricigo://refer/A%26B%2FC%3FX%3D1'],
  ] as const)('the links of /%s keep a code with the signs of an address in one piece', async (kind, login, app) => {
    await open(kind, 'A%26B%2FC%3Fx%3D1', null);
    await waitFor(() => expect(linkTo('/login')).toBe(login));
    expect(linkTo('tricigo://')).toBe(app);
  });
});
