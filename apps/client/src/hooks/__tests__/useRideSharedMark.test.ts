// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Cross-review fix-qa-round6-v2, round 2: a read of the "shared" mark that
// started before a share (on focus or foreground) answered after it and hid
// "Dejar de compartir" again.

type Pending = { key: string; resolve: (v: string | null) => void };
const reads: Pending[] = [];
const stored = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn((key: string) => new Promise<string | null>((resolve) => reads.push({ key, resolve }))),
    setItem: vi.fn(async (key: string, value: string) => { stored.set(key, value); }),
    removeItem: vi.fn(async (key: string) => { stored.delete(key); }),
  },
}));

let focus: (() => void) | null = null;
vi.mock('../useRefreshOnFocus', () => ({
  useRefreshOnFocus: (fn: () => void) => { focus = fn; },
}));

import { useRideSharedMark } from '../useRideSharedMark';
import { shareRideLink, sharedByRiderKey } from '@/lib/sharedTrip';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest: ReturnType<typeof useRideSharedMark> | null = null;
function Probe(props: { rideId: string }) {
  latest = useRideSharedMark(props.rideId);
  return null;
}

let root: Root;
beforeEach(() => {
  reads.length = 0;
  stored.clear();
  latest = null;
  focus = null;
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
});

const render = (rideId: string) => act(() => root.render(React.createElement(Probe, { rideId })));
const answer = async (i: number, value: string | null) => {
  await act(async () => { reads[i]!.resolve(value); });
};
const share = async (rideId: string) => {
  await act(async () => {
    await shareRideLink(rideId, { message: 'link + code' }, {
      share: async () => ({ action: 'sharedAction' }),
      sharedAction: 'sharedAction',
      remember: (key) => import('@react-native-async-storage/async-storage').then((m) => m.default.setItem(key, '1')),
      markShared: () => latest!.markShared(),
    });
  });
};

describe('useRideSharedMark', () => {
  it('a read that started before the share does not undo it', async () => {
    render('ride-A');
    await answer(0, null);
    expect(latest?.sharedByRider).toBe(false);

    act(() => focus!()); // foreground: a read is now pending
    expect(reads).toHaveLength(2);

    await share('ride-A');
    expect(stored.get(sharedByRiderKey('ride-A'))).toBe('1');
    expect(latest?.sharedByRider).toBe(true);

    await answer(1, null); // the old read answers late
    expect(latest?.sharedByRider).toBe(true);
  });

  it('a read that started before "dejar de compartir" does not bring the mark back', async () => {
    stored.set(sharedByRiderKey('ride-A'), '1');
    render('ride-A');
    await answer(0, '1');
    expect(latest?.sharedByRider).toBe(true);

    act(() => focus!());
    await act(async () => { await latest!.clearShared(); });
    expect(stored.has(sharedByRiderKey('ride-A'))).toBe(false);
    expect(latest?.sharedByRider).toBe(false);

    await answer(1, '1');
    expect(latest?.sharedByRider).toBe(false);
  });

  it('a share stored from another screen shows up on focus', async () => {
    render('ride-A');
    await answer(0, null);
    act(() => focus!());
    await answer(1, '1');
    expect(latest?.sharedByRider).toBe(true);
  });

  it('another ride never shows the mark of the previous one', async () => {
    render('ride-A');
    await answer(0, '1');
    expect(latest?.sharedByRider).toBe(true);

    render('ride-B');
    expect(latest?.sharedByRider).toBe(false);
    await answer(1, null);
    expect(latest?.sharedByRider).toBe(false);
  });

  it('a late read of the previous ride does not mark the new one', async () => {
    render('ride-A');
    render('ride-B');
    await answer(1, null);
    await answer(0, '1');
    expect(latest?.sharedByRider).toBe(false);
  });
});
