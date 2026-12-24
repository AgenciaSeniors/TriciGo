// ============================================================
// Driver home header on narrow phones (TG-110 round 1, R1).
//
// Side by side with the logo, "Conductor" had 16 pt left at 360 pt offline; reconnecting, the full
// header needed 490 pt. Now the role goes under the wordmark (TG-8), a state of two words goes in
// two lines, and at 320 the header takes tighter spaces: every state is said whole and nothing
// overlaps.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const network = vi.hoisted(() => ({
  listeners: new Set<(s: { isConnected: boolean; isInternetReachable: boolean }) => void>(),
  width: 390,
  fontScale: 1,
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: (fn: (s: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
      network.listeners.add(fn); return () => network.listeners.delete(fn);
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));
vi.mock('react-native', async (importOriginal) => {
  const RN = await importOriginal<typeof import('react-native')>();
  return { ...RN, useWindowDimensions: () => ({ width: network.width, height: 800, scale: 2, fontScale: network.fontScale }) };
});

import { HomeHeader, homeHeaderFits } from '@/components/HomeHeader';

const D = { ns: 'driver' };
const setNet = (up: boolean) => act(async () => {
  for (const fn of network.listeners) fn({ isConnected: up, isInternetReachable: up });
});
const logoText = () => document.querySelector('[data-testid="home-header-logo"]')!.textContent ?? '';
const statusPill = () => document.querySelector('[data-testid="home-header-status"]')!;
const statusText = () => statusPill().textContent ?? '';
const Header = (p: { isOnline: boolean }) => <HomeHeader isOnline={p.isOnline} notifEnabled />;

const isCompact = () => document.querySelector('[data-testid="home-header-logo"]')!.getAttribute('data-compact') === 'true';

beforeEach(async () => {
  Object.assign(network, { width: 390, fontScale: 1 });
  await setNet(true);
});

describe('home header on narrow phones', () => {
  it.each([320, 360, 390])('%i pt, every state: the role and the state are said in full, and they fit', async (width) => {
    network.width = width;
    for (const [isOnline, up] of [[false, true], [true, true], [true, false]] as const) {
      await setNet(up);
      const view = await renderScreen(Header, { isOnline });
      const state = isOnline ? tr('home.online', D) : tr('home.offline', D);
      // TG-113: without signal the pill is an icon, and its words are for a screen reader.
      expect(statusText(), `${width} ${isOnline} ${up}`).toBe(isOnline && !up ? '' : state);
      if (isOnline && !up) expect(statusPill().getAttribute('aria-label')).toBe(tr('home.reconnecting', D));
      expect(logoText()).toContain(tr('common.driver_label', D));
      expect(homeHeaderFits({ width, bell: true, state, compact: isCompact() }), `${width} ${isOnline} ${up}`).toBe(true);
      await view.unmount();
    }
  });

  it.each([[320, 1, true], [360, 1, false], [360, 1.3, true], [430, 1, false]] as const)(
    '%i pt with the text at %f: tighter spaces %s, the same online and offline', async (width, fontScale, tight) => {
      Object.assign(network, { width, fontScale });
      for (const isOnline of [true, false]) {
        const view = await renderScreen(Header, { isOnline });
        expect(isCompact()).toBe(tight);
        await view.unmount();
      }
    },
  );

  it('320 pt reconnecting: an icon, with the state for a screen reader (TG-113)', async () => {
    network.width = 320;
    await setNet(false);
    await renderScreen(Header, { isOnline: true });
    expect(statusText()).toBe('');
    expect(statusPill().querySelector('[data-icon$=":cloud-offline-outline"]')).not.toBeNull();
    expect(statusPill().getAttribute('aria-label')).toBe(tr('home.reconnecting', D));
  });
});
