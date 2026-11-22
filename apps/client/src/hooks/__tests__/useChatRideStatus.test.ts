// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// Cross-review fix-qa-round6-v2 R1-02: a chat opened from a notification read
// the ride status once, so the composer stayed on when the ride ended.

type Call = { rideId: string; resolve: (v: { status: string } | null) => void; reject: (e: unknown) => void };
const calls: Call[] = [];
vi.mock('@tricigo/api', () => ({
  rideService: {
    getRideWithDriver: vi.fn((rideId: string) => new Promise((resolve, reject) => calls.push({ rideId, resolve, reject }))),
  },
}));

import { useChatRideStatus } from '../useChatRideStatus';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const POLL = 20_000;
let latest: string | null = 'unset';
function Probe(props: { rideId: string; storeStatus: string | null }) {
  latest = useChatRideStatus(props.rideId, props.storeStatus, POLL);
  return null;
}

let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  latest = 'unset';
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const render = (rideId: string, storeStatus: string | null = null) =>
  act(() => root.render(React.createElement(Probe, { rideId, storeStatus })));
const answer = async (i: number, status: string) => {
  await act(async () => { calls[i]!.resolve({ status }); });
};
const tick = async () => {
  await act(async () => { vi.advanceTimersByTime(POLL); });
};

describe('useChatRideStatus', () => {
  it('sees the ride end while the chat stays open', async () => {
    render('ride-A');
    await answer(0, 'in_progress');
    expect(latest).toBe('in_progress');

    await tick();
    expect(calls).toHaveLength(2);
    await answer(1, 'completed');
    expect(latest).toBe('completed');

    // Closed: no more requests.
    await tick();
    await tick();
    expect(calls).toHaveLength(2);
  });

  it('another ride never shows the previous ride status', async () => {
    render('ride-A');
    await answer(0, 'completed');
    expect(latest).toBe('completed');

    render('ride-B');
    expect(latest).toBeNull();
    await act(async () => { calls[1]!.reject(new Error('offline')); });
    expect(latest).toBeNull();
  });

  it('a late answer for the previous ride does not write', async () => {
    render('ride-A');
    render('ride-B');
    await answer(1, 'in_progress');
    await answer(0, 'completed');
    expect(latest).toBe('in_progress');
  });

  it('a late answer from an older poll of the same ride does not write', async () => {
    render('ride-A');
    await tick(); // second request while the first is still pending
    await answer(1, 'completed');
    await answer(0, 'in_progress');
    expect(latest).toBe('completed');
  });

  it('with the status in the store it asks nothing', async () => {
    render('ride-A', 'accepted');
    await tick();
    expect(calls).toHaveLength(0);
    expect(latest).toBe('accepted');
  });
});
