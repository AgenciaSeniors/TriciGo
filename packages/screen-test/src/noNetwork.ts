// Screen tests — no request leaves the machine. The fake Supabase client has
// its own fetch (fakeSupabase.ts); anything else a screen fetches (a route from
// OSRM or Mapbox, a Google API) fails here at once, the way it fails on a phone
// without internet, and is recorded so a test can say what was attempted.
// A WebSocket (Supabase Realtime) never connects: see OfflineWebSocket.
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

/**
 * A WebSocket that never connects and never fails: a socket still dialing on a
 * phone with no signal. jsdom's own WebSocket opens a real connection, so a
 * Realtime channel in a screen test went to the network, and its error arrived
 * on the real clock, at a moment no test controls. Under CI load the presence
 * channel of the client's searching screen failed after the test had set its
 * drivers, and its onSync([]) erased them: 5 of 7 CI runs of master on
 * 2026-12-14 (searching.screen.test.tsx, TG-156). Here a channel only ever
 * changes state through realtime-js's own join timeout, which follows the
 * test's timers (10 s, fake or real).
 */
class OfflineWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly url: string;
  readonly protocol = '';
  readonly extensions = '';
  readonly bufferedAmount = 0;
  binaryType: BinaryType = 'blob';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string | URL) {
    super();
    this.url = String(url);
    attempts.push(this.url);
  }

  send(): void {
    // What a browser does with a socket that is not open yet.
    throw new DOMException('screen test: the WebSocket never connects', 'InvalidStateError');
  }

  close(): void {
    // Closed by the app (it left the screen): no event, the app is not listening any more.
    this.readyState = 3;
  }
}

export function installNoNetwork(): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (fakeBackend && url.startsWith(FAKE_SUPABASE_URL + '/')) return fakeBackend(input, init);
    attempts.push(url);
    throw new TypeError(`Network request failed (screen test: no network for ${url})`);
  }) as typeof fetch;
  globalThis.WebSocket = OfflineWebSocket as unknown as typeof WebSocket;
}

/** URLs a screen tried to fetch outside the fake Supabase, and WebSockets it opened, in order. */
export function networkAttempts(): string[] {
  return [...attempts];
}

export function clearNetworkAttempts(): void {
  attempts.length = 0;
  fakeBackend = null;
}
