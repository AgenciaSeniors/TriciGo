// ============================================================
// TG-7: opening a link flashed near black before a light screen. Three routes
// only redirect (a gift QR and the two returns of a card payment): they show the
// page of the theme in use, and what they do with the link does not change.
// ============================================================

import { act, useState, type ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { networkAttempts } from '@tricigo/screen-test/network';
import { router, setSearchParams } from '@tricigo/screen-test/expo-router';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import GiftDeepLink from '../../../app/gift/[code]';
import ClientUniversalLinkRedirect from '../../../app/app/client/wallet';
import ClientCorporateUniversalLinkRedirect from '../../../app/app/client/profile/corporate';
import { contrast, over } from './colour';

interface Landing {
  name: string;
  Route: ComponentType;
  param: string;
  after: number;
  to: string;
  plain: string;
}

// A code or an id as a third party could write it: it must arrive as one value.
const ODD = 'A1 b&c=d#e/ñ';
const LANDINGS: Landing[] = [
  { name: 'gift QR', Route: GiftDeepLink, param: 'code', after: 50, to: '/wallet/gift?code=', plain: '/wallet/gift' },
  { name: 'card payment', Route: ClientUniversalLinkRedirect, param: 'intent', after: 100, to: '/(tabs)/wallet?intent=', plain: '/(tabs)/wallet' },
  { name: 'company card payment', Route: ClientCorporateUniversalLinkRedirect, param: 'intent', after: 100, to: '/profile/corporate?intent=', plain: '/profile/corporate' },
];

/** The whole page: what is behind the spinner. */
const page = () => document.querySelector<HTMLElement>('[role="progressbar"]')!.parentElement!;
const paper = (mode: 'light' | 'dark') => over((mode === 'dark' ? cubanDark : cubanLight).bg.paper, '#000000');
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const initialMode = themeStore.getState().mode;
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  setThemeMode(initialMode);
});

describe.each(LANDINGS)('the landing of a $name', ({ Route, param, after, to, plain }) => {
  it.each(['light', 'dark'] as const)('is the page of the %s theme, with a spinner that reads on it', async (mode) => {
    setThemeMode(mode);
    setSearchParams({ [param]: 'abc123' });
    await renderScreen(Route);
    expect(getComputedStyle(page()).backgroundColor).toBe(paper(mode));
    const spinner = page().querySelector<HTMLElement>('[role="progressbar"]')!;
    const stroke = spinner.querySelector<SVGCircleElement>('circle:last-child')!.style.stroke;
    expect(contrast(stroke, paper(mode))).toBeGreaterThanOrEqual(3);
  });

  it('follows a theme change without starting again, and goes once', async () => {
    setThemeMode('dark');
    setSearchParams({ [param]: ODD });
    await renderScreen(Route);
    await wait(after - 20);
    await act(async () => setThemeMode('light'));
    expect(getComputedStyle(page()).backgroundColor).toBe(paper('light'));
    await wait(19);
    expect(router.replace).not.toHaveBeenCalled();
    await wait(1);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(`${to}${encodeURIComponent(ODD)}`);
    await wait(5_000);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each([undefined, ''])('goes to the plain screen when the link has no value (%s)', async (value) => {
    setSearchParams({ [param]: value });
    await renderScreen(Route);
    await wait(after);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(plain);
  });

  it('goes with the last link when another one opens on the same screen', async () => {
    let render!: (n: number) => void;
    const Host = () => { render = useState(0)[1]; return <Route />; };
    setSearchParams({ [param]: 'first' });
    await renderScreen(Host);
    await wait(after - 20);
    setSearchParams({ [param]: 'second' });
    await act(async () => render(1));
    await wait(5_000);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(`${to}second`);
  });

  it('does nothing when it closes before its time', async () => {
    setSearchParams({ [param]: 'abc123' });
    const { unmount } = await renderScreen(Route);
    await unmount();
    await wait(5_000);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('reads and sends nothing, and shows no part of the link', async () => {
    setSearchParams({ [param]: 'abc123' });
    await renderScreen(Route);
    await wait(after);
    expect(backend.requests).toHaveLength(0);
    expect(networkAttempts()).toHaveLength(0);
    expect(screenText()).not.toContain('abc123');
  });

  it.each([['es', 'Cargando...'], ['en', 'Loading...'], ['pt', 'Carregando...']])('says it is loading in %s', async (lng, label) => {
    await i18n.changeLanguage(lng);
    setSearchParams({ [param]: 'abc123' });
    await renderScreen(Route);
    expect(page().querySelector(`[aria-label="${label}"]`)).not.toBeNull();
  });
});
