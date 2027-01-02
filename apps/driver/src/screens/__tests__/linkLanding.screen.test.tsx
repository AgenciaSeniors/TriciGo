// ============================================================
// TG-7: the links of the driver app flashed near black before a cream screen, as
// the rider's did. Three routes only redirect (a gift QR, the return of a card
// payment and the renewal of a document): they show the page they open on, and
// what they do with the link does not change.
// ============================================================

import { act, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { networkAttempts } from '@tricigo/screen-test/network';
import { router, setSearchParams } from '@tricigo/screen-test/expo-router';
import { cubanDark, cubanLight } from '@tricigo/theme';
import GiftDeepLink from '../../../app/gift/[code]';
import DriverUniversalLinkRedirect from '../../../app/app/driver/wallet';
import ProfileDocumentsRedirect from '../../../app/app/driver/profile/documents';
import { contrast, hex, parseColor } from './support/nativewindColors';

// The driver app stays light; the landing must still agree with NativeWind, which paints the screen after it.
const theme = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));
vi.mock('nativewind', async (original) => ({
  ...(await original<typeof import('nativewind')>()),
  useColorScheme: () => ({ colorScheme: theme.scheme, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
}));

interface Landing {
  name: string;
  Route: ComponentType;
  /** The value of the link and where it ends, or none when the link carries nothing. */
  param?: string;
  after: number;
  plain: string;
  withValue?: string;
}

// A code as a third party could write it: it must arrive as one value.
const ODD = 'A1 b&c=d#e/ñ';
const LANDINGS: Landing[] = [
  { name: 'gift QR', Route: GiftDeepLink, param: 'code', after: 50, plain: '/wallet/gift', withValue: '/wallet/gift?code=' },
  { name: 'card payment', Route: DriverUniversalLinkRedirect, param: 'intent', after: 100, plain: '/(tabs)/wallet', withValue: '/(tabs)/wallet?intent=' },
  { name: 'document renewal', Route: ProfileDocumentsRedirect, after: 100, plain: '/profile/documents' },
];

const spinner = () => document.querySelector<HTMLElement>('[role="progressbar"]')!;
/** The whole page: what is behind the spinner. */
const page = () => spinner().parentElement!;
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  theme.scheme = 'light';
  setSearchParams({});
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe.each(LANDINGS)('the landing of a $name', ({ Route, param, after, plain, withValue }) => {
  it.each(['light', 'dark'] as const)('is the page of the %s scheme, with a spinner that reads on it', async (scheme) => {
    theme.scheme = scheme;
    await renderScreen(Route);
    const paper = parseColor(getComputedStyle(page()).backgroundColor)!;
    expect(hex(paper)).toBe((scheme === 'dark' ? cubanDark : cubanLight).bg.paper);
    const stroke = spinner().querySelector<SVGCircleElement>('circle:last-child')!.style.stroke;
    expect(contrast(parseColor(stroke)!, paper)).toBeGreaterThanOrEqual(3);
  });

  it('goes once, at its time, with the value of the link whole', async () => {
    if (param) setSearchParams({ [param]: ODD });
    await renderScreen(Route);
    await wait(after - 1);
    expect(router.replace).not.toHaveBeenCalled();
    await wait(1);
    const to = withValue ? `${withValue}${encodeURIComponent(ODD)}` : plain;
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(to);
    await wait(5_000);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('goes to the plain screen when the link has no value', async () => {
    await renderScreen(Route);
    await wait(after);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(plain);
  });

  it('does nothing when it closes before its time', async () => {
    const { unmount } = await renderScreen(Route);
    await unmount();
    await wait(5_000);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('reads and sends nothing, and shows no part of the link', async () => {
    if (param) setSearchParams({ [param]: 'abc123' });
    await renderScreen(Route);
    await wait(after);
    expect(backend.requests).toHaveLength(0);
    expect(networkAttempts()).toHaveLength(0);
    expect(screenText()).not.toContain('abc123');
  });

  it.each([['es', 'Cargando...'], ['en', 'Loading...'], ['pt', 'Carregando...']])('says it is loading in %s', async (lng, label) => {
    await i18n.changeLanguage(lng);
    await renderScreen(Route);
    expect(spinner().getAttribute('aria-label')).toBe(label);
  });
});
