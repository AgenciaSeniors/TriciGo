// Screen tests — no request leaves the machine. The fake Supabase client has
// its own fetch (fakeSupabase.ts); anything else a screen fetches (a route from
// OSRM or Mapbox, a Google API) fails here at once, the way it fails on a phone
// without internet, and is recorded so a test can say what was attempted.
const attempts: string[] = [];

/** The fake Supabase project (fakeSupabase.ts). setup-native.ts and setup-web.ts point the apps' env at it. */
export const FAKE_SUPABASE_URL = 'https://screen-test.supabase.co';
export const FAKE_SUPABASE_KEY = 'sb_publishable_screen_test';

let fakeBackend: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | null = null;

/**
 * Some helpers call the Supabase REST API with a bare fetch and the env URL
 * instead of the client (reverse geocoding in @tricigo/utils/geo). The fake
 * backend registers here so those requests reach it too.
 */
export function setFakeBackendFetch(handler: typeof fakeBackend): void {
  fakeBackend = handler;
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

export function installNoNetwork(): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (fakeBackend && url.startsWith(FAKE_SUPABASE_URL + '/')) return fakeBackend(input, init);
    attempts.push(url);
    throw new TypeError(`Network request failed (screen test: no network for ${url})`);
  }) as typeof fetch;
}

/** URLs a screen tried to fetch outside the fake Supabase, in order. */
export function networkAttempts(): string[] {
  return [...attempts];
}

export function clearNetworkAttempts(): void {
  attempts.length = 0;
  fakeBackend = null;
}
