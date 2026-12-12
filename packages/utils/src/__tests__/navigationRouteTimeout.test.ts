// ============================================================
// A route request always ends. The public OSRM fallback had no time limit: on a line that
// accepts the connection and never answers, the driver's navigation waited for it, and a
// deviation could not be recalculated while one was on its way (TG-78 cross-review).
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchNavigationRoute } from '../geo';

/** A server that answers the headers and never finishes the body, whatever the signal says. */
const stallsInBody = vi.fn(async (_url: string, _init?: RequestInit) =>
  ({ ok: true, json: () => new Promise<unknown>(() => {}) }) as unknown as Response);

/** A server that takes the request and never answers; it ends only when aborted. */
const hangs = vi.fn((_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));

beforeEach(() => {
  vi.useFakeTimers();
  hangs.mockClear();
  vi.stubGlobal('fetch', hangs);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('fetchNavigationRoute', () => {
  it.each([
    ['only OSRM', '', 1, 8_000],
    ['Mapbox, then OSRM', 'pk.test', 2, 16_000],
  ])('answers null when no server answers (%s)', async (_name, token, requests, limitMs) => {
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', token);
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', '');
    const done = vi.fn();
    void fetchNavigationRoute({ lat: 23.13, lng: -82.38 }, { lat: 23.14, lng: -82.37 }).then(done);
    await vi.advanceTimersByTimeAsync(limitMs + 100);
    expect(hangs).toHaveBeenCalledTimes(requests);
    expect(done).toHaveBeenCalledWith(null);
  });

  it.each([
    ['only OSRM', '', 1, 8_000],
    ['Mapbox, then OSRM', 'pk.test', 2, 16_000],
  ])('answers null when a server sends the headers and the body never ends (%s)', async (_name, token, requests, limitMs) => {
    vi.stubGlobal('fetch', stallsInBody);
    stallsInBody.mockClear();
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', token);
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_TOKEN', '');
    const done = vi.fn();
    void fetchNavigationRoute({ lat: 23.13, lng: -82.38 }, { lat: 23.14, lng: -82.37 }).then(done);
    await vi.advanceTimersByTimeAsync(limitMs + 100);
    expect(stallsInBody).toHaveBeenCalledTimes(requests);
    expect(done).toHaveBeenCalledWith(null);
  });
});
