// ============================================================
// After the visitor withdraws the consent, nothing leaves the page (TG-16).
//
// posthog-js itself, not a fake: it queues events for 3 s, retries the ones
// that failed and empties both queues when the page closes, and none of that
// asks for consent again (cross-review pr1375-r3, P1-1 and P1-2). The stored
// answer is the only one that counts (pr1375-r5, P1-1). Only the network is a
// fake: every fetch and every sendBeacon lands in `sent`.
//
// "Another tab" is the same localStorage changed without telling this page:
// that is what a tab the browser had frozen finds when it wakes up.
// ============================================================

import { gunzipSync } from 'node:zlib';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { identifyUser, trackEvent } from '@tricigo/utils/analytics';
import { CONSENT_STORAGE_KEY, clearConsent, writeConsent } from '../lib/cookieConsent';
import { startWebAnalytics, stopWebAnalytics } from '../lib/webAnalytics';

// The real library and real waits for its compression: slower than a unit test on a busy machine.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

interface Sent {
  by: 'fetch' | 'beacon';
  keepalive?: boolean;
  events: string[];
}
const sent: Sent[] = [];
/** What the fake network does with a request: answer with a status, or keep it open. */
let network: number | 'open' = 200;
let open: { signal: AbortSignal | null | undefined }[] = [];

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

/** The names of the events in a request body (gzip, base64 form or JSON). */
async function eventNames(body: unknown): Promise<string[]> {
  const raw = await bytes(body);
  let text = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw).toString('utf8') : new TextDecoder().decode(raw);
  if (text.startsWith('data=')) text = Buffer.from(decodeURIComponent(text.slice(5)), 'base64').toString('utf8');
  const json = JSON.parse(text) as { batch?: { event: string }[] } | { event: string }[] | { event: string };
  const list = Array.isArray(json) ? json : 'batch' in json && json.batch ? json.batch : [json as { event: string }];
  return list.map((e) => e.event);
}

const realTimeout = globalThis.setTimeout;
/** Real time for the promises and the body compression (another thread); the fake timers stay where they are. */
async function settle() {
  for (let i = 0; i < 4; i++) await new Promise<void>((r) => realTimeout(r, 10));
}
async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}
/** Everything that makes posthog-js send: its batch and retry timers, the network coming back, and closing the page. */
async function everyWayOut() {
  await pass(60_000);
  window.dispatchEvent(new Event('online'));
  await settle();
  window.dispatchEvent(new Event('pagehide'));
  window.dispatchEvent(new Event('beforeunload'));
  await settle();
}
const names = () => sent.flatMap((s) => s.events);
const rides = () => names().filter((n) => n.startsWith('ride_'));
const phKeys = () =>
  [...Object.keys(localStorage), ...Object.keys(sessionStorage), ...document.cookie.split(/; */)].filter((k) => /^(__)?ph_/.test(k));

beforeAll(async () => {
  // posthog-js keeps the fetch and the navigator it finds when it loads.
  window.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    // What a browser does with a signal that is already aborted: no request.
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const record: Sent = { by: 'fetch', keepalive: init?.keepalive, events: [] };
    sent.push(record);
    record.events = await eventNames(init?.body);
    if (network === 'open') {
      open.push({ signal: init?.signal });
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return new Response('{}', { status: network });
  }) as typeof fetch;
  Object.defineProperty(navigator, 'sendBeacon', {
    configurable: true,
    value: (_url: string, body: unknown) => {
      const record: Sent = { by: 'beacon', events: [] };
      sent.push(record);
      void eventNames(body).then((n) => { record.events = n; });
      return true;
    },
  });
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  });
  await import('posthog-js');
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_API_KEY', 'phc_withdrawal_test');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', 'https://us.i.posthog.com');
  network = 200;
  open = [];
  sent.length = 0;
});

afterEach(async () => {
  clearConsent();
  await stopWebAnalytics();
  await everyWayOut();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

/** The visitor accepts. */
async function accept() {
  writeConsent('all');
  expect(await startWebAnalytics()).toBe(true);
  await pass(5000);
  sent.length = 0;
}
/** What the banner does when the visitor withdraws here. */
async function withdraw() {
  clearConsent();
  await stopWebAnalytics();
}

describe('with consent', () => {
  it('a ride event leaves with the next batch', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'r1' });
    expect(names()).toEqual([]);
    await pass(5000);
    expect(rides()).toEqual(['ride_requested']);
    // Chromium does not cut a keepalive request when its signal is aborted.
    expect(sent.some((s) => s.keepalive)).toBe(false);
  });

  it('closing the page sends what was waiting', async () => {
    await accept();
    trackEvent('ride_rated', { ride_id: 'r1' });
    window.dispatchEvent(new Event('pagehide'));
    // Before the event returns (the page is gone after it), and in a request that outlives the page.
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((s) => s.by === 'fetch' && s.keepalive)).toBe(true);
    await settle();
    expect(rides()).toEqual(['ride_rated']);
  });
});

describe('withdrawn in this tab', () => {
  it('an event waiting for its batch never leaves', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'r1' });
    await withdraw();
    await everyWayOut();
    expect(names()).toEqual([]);
  });

  it('closing the page right after does not send it either', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'r1' });
    await withdraw();
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(names()).toEqual([]);
  });

  it('an event that failed and waits for a retry is not tried again', async () => {
    await accept();
    network = 503;
    trackEvent('ride_requested', { ride_id: 'r1' });
    await pass(5000);
    expect(rides()).toEqual(['ride_requested']);
    sent.length = 0;
    network = 200;
    await withdraw();
    await everyWayOut();
    expect(names()).toEqual([]);
  });

  it('a request on its way is aborted and not repeated', async () => {
    await accept();
    network = 'open';
    trackEvent('ride_requested', { ride_id: 'r1' });
    await pass(5000);
    expect(open).toHaveLength(1);
    expect(open[0]!.signal?.aborted).toBe(false);
    await withdraw();
    expect(open[0]!.signal?.aborted).toBe(true);
    sent.length = 0;
    network = 200;
    await everyWayOut();
    expect(names()).toEqual([]);
  });

  it('accepting again sends only what happens after it', async () => {
    await accept();
    network = 503;
    trackEvent('ride_requested', { ride_id: 'failed before' });
    await pass(5000);
    network = 200;
    trackEvent('ride_canceled', { ride_id: 'waiting before' });
    await withdraw();
    sent.length = 0;

    writeConsent('all');
    expect(await startWebAnalytics()).toBe(true);
    trackEvent('ride_rated', { ride_id: 'after' });
    await everyWayOut();
    expect(rides()).toEqual(['ride_rated']);
  });

  it('page views come only from the banner, so accepting again neither loses nor repeats them', async () => {
    await accept();
    await withdraw();
    writeConsent('all');
    await startWebAnalytics();
    history.pushState({}, '', '/blog');
    await pass(5000);
    expect(names()).toEqual([]);
    trackEvent('$pageview');
    await pass(5000);
    expect(names()).toEqual(['$pageview']);
    history.replaceState({}, '', '/');
  });

  it('leaves nothing of PostHog in the browser, also after its timers and the page closing', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'r1' });
    expect(phKeys()).not.toEqual([]);
    await withdraw();
    expect(phKeys()).toEqual([]);
    history.pushState({}, '', '/blog');
    trackEvent('ride_rated', { ride_id: 'r1' });
    await everyWayOut();
    expect(phKeys()).toEqual([]);
    history.replaceState({}, '', '/');
  });
});

describe('withdrawn in another tab, before this one hears about it', () => {
  it('captures nothing new and sends nothing it had', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'before' });
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    trackEvent('ride_rated', { ride_id: 'after' });
    await everyWayOut();
    expect(names()).toEqual([]);
  });

  it('closing this tab sends nothing', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'before' });
    localStorage.clear();
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(names()).toEqual([]);
  });

  it('withdrawn and accepted again there: what this tab had from before still does not leave', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'before' });
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: 1, choice: 'all', at: '2030-01-01T00:00:00.000Z' }));
    await everyWayOut();
    expect(names()).toEqual([]);
  });

  it('does not start on an answer that is gone by then', async () => {
    writeConsent('all');
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    expect(await startWebAnalytics()).toBe(false);
    await everyWayOut();
    expect(names()).toEqual([]);
  });
});

/** Makes these localStorage calls fail, as a full or blocked storage does; returns the function that fixes it. */
function breakStorage(...methods: ('getItem' | 'setItem' | 'removeItem')[]): () => void {
  const spies = methods.map((m) =>
    vi.spyOn(Storage.prototype, m).mockImplementation(() => {
      throw new DOMException('the storage does not work', 'QuotaExceededError');
    }),
  );
  return () => spies.forEach((spy) => spy.mockRestore());
}
/** What another tab stored, without the event that tells this one. */
const inAnotherTab = (choice: 'all' | 'essential') =>
  localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: 1, choice, at: '2030-01-01T00:00:00.000Z' }));

describe('two tabs: accepted in A, withdrawn in B, and then A goes on', () => {
  it('A sends nothing, identifies nobody and stores nothing of PostHog', async () => {
    await accept();
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    identifyUser('7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', { email: 'ana@example.com' });
    trackEvent('ride_requested', { ride_id: 'r1' });
    expect(phKeys()).toEqual([]);
    await everyWayOut();
    expect(names()).toEqual([]);
    expect(phKeys()).toEqual([]);
    expect(await startWebAnalytics()).toBe(false);
  });

  it('an "Aceptar" that A could not store does not come back after B answered and withdrew', async () => {
    const fix = breakStorage('setItem');
    writeConsent('all');
    await startWebAnalytics();
    fix();
    // B answers, with the storage working again, and then withdraws.
    inAnotherTab('essential');
    stopWebAnalytics();
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    expect(await startWebAnalytics()).toBe(false);
    trackEvent('ride_rated', { ride_id: 'r1' });
    await everyWayOut();
    expect(names()).toEqual([]);
  });
});

describe('a storage that does not work', () => {
  it.each([
    ['blocked', ['getItem', 'setItem', 'removeItem'] as const],
    ['full', ['setItem'] as const],
  ])('%s from the start: "Aceptar" is not saved and PostHog never starts', async (_how, methods) => {
    const fix = breakStorage(...methods);
    try {
      expect(writeConsent('all')).toBe(false);
      expect(await startWebAnalytics()).toBe(false);
      trackEvent('ride_requested', { ride_id: 'r1' });
      await everyWayOut();
      expect(names()).toEqual([]);
    } finally {
      fix();
    }
    expect(phKeys()).toEqual([]);
  });

  it.each([
    ['it can no longer be read', ['getItem', 'setItem', 'removeItem'] as const],
    ['it can no longer be written', ['setItem', 'removeItem'] as const],
  ])('in the middle of a visit, %s: what was waiting and what comes next stay here', async (_how, methods) => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'before' });
    const fix = breakStorage(...methods);
    try {
      trackEvent('ride_rated', { ride_id: 'after' });
      await everyWayOut();
      expect(names()).toEqual([]);
    } finally {
      fix();
    }
  });

  it('a withdrawal the browser does not let us store still stops everything', async () => {
    await accept();
    trackEvent('ride_requested', { ride_id: 'before' });
    const fix = breakStorage('setItem', 'removeItem');
    try {
      expect(clearConsent()).toBe(false);
      expect(await startWebAnalytics()).toBe(false);
      trackEvent('ride_rated', { ride_id: 'after' });
      await everyWayOut();
      expect(names()).toEqual([]);
    } finally {
      fix();
    }
  });
});

describe('withdrawn while posthog-js is still downloading', () => {
  /** startWebAnalytics with a download of the real library that ends when the test says so. */
  function slowStart() {
    let arrive!: () => void;
    const gate = new Promise<void>((resolve) => { arrive = resolve; });
    const on = startWebAnalytics(async () => {
      await gate;
      return (await import('posthog-js')).default;
    });
    return { on, arrive };
  }

  it('in another tab, without its event: it is never initialized', async () => {
    writeConsent('all');
    const { on, arrive } = slowStart();
    localStorage.removeItem(CONSENT_STORAGE_KEY);
    arrive();
    expect(await on).toBe(false);
    trackEvent('ride_requested', { ride_id: 'r1' });
    await everyWayOut();
    expect(names()).toEqual([]);
    expect(phKeys()).toEqual([]);
  });

  it('and the storage stops working: it is never initialized', async () => {
    writeConsent('all');
    const { on, arrive } = slowStart();
    const fix = breakStorage('setItem', 'removeItem');
    try {
      arrive();
      expect(await on).toBe(false);
      trackEvent('ride_requested', { ride_id: 'r1' });
      await everyWayOut();
      expect(names()).toEqual([]);
    } finally {
      fix();
    }
  });
});
