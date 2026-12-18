// ============================================================
// The home's TriciCoin balance (TG-110 B2, R2): read again when the trip closes (its commission
// left the balance), when the connection comes back, and once — not twice — on mount.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';

const { netListeners } = vi.hoisted(() => ({
  netListeners: [] as Array<(s: { isConnected: boolean; isInternetReachable: boolean }) => void>,
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: (fn: (s: { isConnected: boolean; isInternetReachable: boolean }) => void) => { netListeners.push(fn); return () => {}; },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

import { walletService } from '@tricigo/api';
import { homeCreditRefreshKey, useHomeCredit } from '@/hooks/useHomeCredit';

function setNet(up: boolean) {
  act(() => { netListeners.forEach((fn) => fn({ isConnected: up, isInternetReachable: up })); });
}

let shown: number | null = null;
let props = { isOnline: true, key: 'x' as unknown };
let setProps: (p: typeof props) => void = () => {};
function Probe() {
  const [p, set] = useState(props);
  setProps = set;
  shown = useHomeCredit('user-1', p.isOnline, p.key);
  return null;
}
const update = (p: typeof props) => act(async () => { props = p; setProps(p); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('useHomeCredit', () => {
  let available = 5000;
  let failing = false;
  let reads = 0;
  beforeEach(() => {
    setNet(true);
    available = 5000; failing = false; reads = 0; shown = null;
    props = { isOnline: true, key: 'x' };
    vi.spyOn(walletService, 'getBalance').mockImplementation(async () => {
      reads += 1;
      if (failing) throw new TypeError('Network request failed');
      return { available } as never;
    });
  });

  it('reads once on mount', async () => {
    await renderScreen(Probe);
    await flush();
    expect(shown).toBe(5000);
    expect(reads).toBe(1);
  });

  it('B2: closing the trip reads again, before the minute and with the driver offline', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const r1 = { id: 'r1', status: 'in_progress' };
      props.key = homeCreditRefreshKey(r1, null);
      await renderScreen(Probe);
      await flush();
      expect(shown).toBe(5000);
      available = 4610; // charged: the commission left the balance
      // The driver closes the summary (r1 is the last ride) and goes offline at once.
      await update({ isOnline: true, key: homeCreditRefreshKey({ ...r1, status: 'completed' }, null) });
      await update({ isOnline: false, key: homeCreditRefreshKey(null, 'r1') });
      await flush();
      expect(shown).toBe(4610);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the key tells an active trip from the same ride closed', () => {
    expect(homeCreditRefreshKey({ id: 'r1', status: 'in_progress' }, null))
      .not.toEqual(homeCreditRefreshKey(null, 'r1'));
    expect(homeCreditRefreshKey({ id: 'r1', status: 'in_progress' }, null))
      .not.toEqual(homeCreditRefreshKey({ id: 'r1', status: 'completed' }, null));
  });

  it('R2: a read that failed offline is retried when the connection comes back, also off shift', async () => {
    props.isOnline = false;
    failing = true;
    setNet(false);
    await renderScreen(Probe);
    await flush();
    expect(shown).toBeNull();
    failing = false;
    setNet(true);
    await flush();
    expect(shown).toBe(5000);
  });
});
