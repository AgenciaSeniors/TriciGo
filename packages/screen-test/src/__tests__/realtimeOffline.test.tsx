// A Realtime channel in a screen test never reaches the network, and it changes
// state only on the test's own clock. With jsdom's WebSocket the connection
// really went out, and its failure arrived whenever the network answered: under
// CI load, after the searching screen test had set its drivers (TG-156).
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installFakeSupabase } from '../fakeSupabase';
import { networkAttempts } from '../noNetwork';

// Read before any test fakes the timers: the wait for a real network answer is in real time.
const realSetTimeout = globalThis.setTimeout;
const waitRealMs = (ms: number) => new Promise((resolve) => realSetTimeout(resolve, ms));

afterEach(() => {
  vi.useRealTimers();
});

describe('Realtime in a screen test', () => {
  it('opens no real socket: it stays connecting, never fails, and the attempt is recorded', async () => {
    const url = 'wss://screen-test.supabase.co/realtime/v1/websocket';
    const socket = new WebSocket(url);
    const events: string[] = [];
    socket.addEventListener('error', () => events.push('error'));
    socket.addEventListener('close', () => events.push('close'));
    socket.addEventListener('open', () => events.push('open'));

    await waitRealMs(1500);

    expect(socket.readyState).toBe(WebSocket.CONNECTING);
    expect(events).toEqual([]);
    expect(networkAttempts()).toContain(url);
  });

  it('a channel reports nothing until its join times out on the test clock', async () => {
    vi.useFakeTimers();
    const { client } = installFakeSupabase();
    const statuses: string[] = [];
    await client.realtime.setAuth();
    client.channel('ride_search:screen-test').subscribe((status) => statuses.push(status));

    await vi.advanceTimersByTimeAsync(9_000);
    await waitRealMs(1500);
    expect(statuses).toEqual([]);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(statuses).toEqual(['TIMED_OUT']);
  });
});
