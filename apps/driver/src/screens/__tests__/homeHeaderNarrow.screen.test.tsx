// ============================================================
// Driver home header on narrow phones (TG-110 round 1, R1).
//
// With the bell, the fixed parts of the header (margins, the logo, the bell, the status pill's
// dot and padding) take 252 pt; "Conductor" and the status text share what is left. At 360 pt
// offline that left 16 pt for "Conductor"; reconnecting, the full header needed 490 pt. Now the
// header drops "Conductor" first, then makes its pills compact and, if the status still does not
// fit, says the short form of the connection state ("Sin conexión"): the state stays readable and
// nothing overlaps.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const network = vi.hoisted(() => ({
  listeners: new Set<(s: { isConnected: boolean; isInternetReachable: boolean }) => void>(),
  width: 390,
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
  return { ...RN, useWindowDimensions: () => ({ width: network.width, height: 800, scale: 2, fontScale: 1 }) };
});

import { HomeHeader, NO_SIGNAL_STATUS, homeHeaderFits, homeHeaderLayout } from '@/components/HomeHeader';

const D = { ns: 'driver' };
const setNet = (up: boolean) => act(async () => {
  for (const fn of network.listeners) fn({ isConnected: up, isInternetReachable: up });
});
const logoText = () => document.querySelector('[data-testid="home-header-logo"]')!.textContent ?? '';
const statusPill = () => document.querySelector('[data-testid="home-header-status"]')!;
const statusText = () => statusPill().textContent ?? '';
const Header = (p: { isOnline: boolean }) => <HomeHeader isOnline={p.isOnline} notifEnabled />;

beforeEach(async () => { await setNet(true); });

describe('home header on narrow phones', () => {
  it.each([320, 360, 390])('%i pt, every state: the state is said in full or short, and it fits', async (width) => {
    network.width = width;
    for (const [isOnline, up] of [[false, true], [true, true], [true, false]] as const) {
      await setNet(up);
      const view = await renderScreen(Header, { isOnline });
      const status = statusText();
      // TG-113: without signal the pill is an icon, and its words are for a screen reader.
      const full = isOnline ? (up ? tr('home.online', D) : NO_SIGNAL_STATUS) : tr('home.offline', D);
      expect(status, `${width} ${isOnline} ${up}`).toBe(full);
      if (isOnline && !up) expect(statusPill().getAttribute('aria-label')).toBe(tr('home.reconnecting', D));
      const label = logoText().includes(tr('common.driver_label', D));
      const compact = document.querySelector('[data-testid="home-header-logo"]')!.getAttribute('data-compact') === 'true';
      expect(homeHeaderFits({ width, bell: true, label: label ? tr('common.driver_label', D) : null, status, compact }),
        `${width} ${isOnline} ${up}: ${status}`).toBe(true);
      await view.unmount();
    }
  });

  it('360 pt offline: "Conductor" gives way, "Fuera de línea" stays whole', async () => {
    network.width = 360;
    await renderScreen(Header, { isOnline: false });
    expect(logoText()).not.toContain(tr('common.driver_label', D));
    expect(statusText()).toBe(tr('home.offline', D));
  });

  it('320 pt reconnecting: an icon, with the state for a screen reader (TG-113)', async () => {
    network.width = 320;
    await setNet(false);
    await renderScreen(Header, { isOnline: true });
    expect(statusText()).toBe('');
    expect(statusPill().getAttribute('aria-label')).toBe(tr('home.reconnecting', D));
  });

  it('a wide phone keeps the full header', () => {
    expect(homeHeaderLayout({ width: 430, bell: true, label: 'Conductor', status: 'Fuera de línea', short: 'Sin conexión' }))
      .toEqual({ showLabel: true, compact: false, status: 'Fuera de línea' });
  });
});
