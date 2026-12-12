// ============================================================
// Tests with the real posthog-js: only the network is a fake (TG-16).
//
// Every fetch and every sendBeacon lands in `sent`, with its events decoded.
// posthog-js keeps the fetch and the navigator it finds when it loads, so
// installPosthogNetwork() runs before it, once per test file.
// ============================================================

import { gunzipSync } from 'node:zlib';
import { vi } from 'vitest';

export interface SentEvent {
  event: string;
  distinct_id?: string;
  properties?: Record<string, unknown>;
}
export interface Sent {
  by: 'fetch' | 'beacon';
  keepalive?: boolean;
  events: SentEvent[];
}
export const sent: Sent[] = [];
export const POSTHOG_TEST_KEY = 'phc_real_library_test';

/** What the fake network does with a request: answer with a status, or keep it open. */
export const network = {
  answer: 200 as number | 'open',
  open: [] as { signal: AbortSignal | null | undefined }[],
};

async function bytes(body: unknown): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof Blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(body);
    });
  }
  return new Uint8Array(body as ArrayBuffer);
}

/** The events in a request body (gzip, base64 form or JSON). */
async function eventsOf(body: unknown): Promise<SentEvent[]> {
  const raw = await bytes(body);
  let text = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString('utf8') : new TextDecoder().decode(raw);
  if (text.startsWith('data=')) text = Buffer.from(decodeURIComponent(text.slice(5)), 'base64').toString('utf8');
  const json = JSON.parse(text) as { batch?: SentEvent[] } | SentEvent[] | SentEvent;
  if (Array.isArray(json)) return json;
  return 'batch' in json && json.batch ? json.batch : [json as SentEvent];
}

const realTimeout = globalThis.setTimeout;
/** Real time for the promises and the body compression (another thread); the fake timers stay where they are. */
export async function settle() {
  for (let i = 0; i < 4; i++) await new Promise<void>((r) => realTimeout(r, 10));
}
export async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}
/** Everything that makes posthog-js send: its batch and retry timers, the network coming back, and closing the page. */
export async function everyWayOut() {
  await pass(60_000);
  window.dispatchEvent(new Event('online'));
  await settle();
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('beforeunload'));
  await settle();
}
/** The keys and cookies of PostHog in this browser. */
export const phKeys = () =>
  [...Object.keys(localStorage), ...Object.keys(sessionStorage), ...document.cookie.split(/; */)].filter((k) => /^(__)?ph_/.test(k));

/** Replaces the network and loads posthog-js on it. */
export async function installPosthogNetwork(): Promise<void> {
  window.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    // What a browser does with a signal that is already aborted: no request.
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const record: Sent = { by: 'fetch', keepalive: init?.keepalive, events: [] };
    sent.push(record);
    record.events = await eventsOf(init?.body);
    if (network.answer === 'open') {
      network.open.push({ signal: init?.signal });
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return new Response('{}', { status: network.answer });
  }) as typeof fetch;
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (_url: string, body: unknown) => {
      const record: Sent = { by: 'beacon', events: [] };
      sent.push(record);
      void eventsOf(body).then((n) => { record.events = n; });
      return true;
    },
  });
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  });
  await import('posthog-js');
}

/** Fake timers, a key in the build and an empty record: before each test. */
export function resetPosthogNetwork(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', POSTHOG_TEST_KEY);
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://us.i.posthog.com');
  network.answer = 200;
  network.open = [];
  sent.length = 0;
}
