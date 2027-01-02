// ============================================================
// public/push-sw.js, the worker of the browser notices (TG-18): what it shows
// and what a press opens, run as the browser runs it, and the headers it is
// served with. jsdom has no workers, so `self` is made here.
// ============================================================

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeInternalPath } from '@tricigo/utils/htmlSafety';
import nextConfig from '../../next.config';

const SITE = 'https://tricigo.com';
const API = 'https://project.supabase.co';
const ID = '11111111-1111-4111-8111-111111111111';
const code = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../public/push-sw.js'), 'utf8');

interface Shown { title: string; options: { body: string; tag: string; data: { path: string } } }
type Handler = (event: Record<string, unknown>) => void;

let handlers: Record<string, Handler>;
let shown: Shown[];
let tabs: { url: string; focus: ReturnType<typeof vi.fn> }[];
let openWindow: ReturnType<typeof vi.fn>;
/** is_web_push_current: whether the sign-in that the notice was sent to still gets them. */
const server = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

/** Sends the event to the worker and waits for what it asked the browser to wait for. */
async function happen(type: string, event: Record<string, unknown>) {
  const work: unknown[] = [];
  handlers[type]!({ ...event, waitUntil: (promise: unknown) => { work.push(promise); } });
  await Promise.all(work);
}

const event = (value: unknown) => ({ data: { json: () => value } });
const notice = (value: Record<string, unknown>) => event({ id: ID, ...value });
const PRIVATE = { title: 'Ana', body: 'Te espero en Neptuno 302', path: '/chat/1' };

async function press(path: unknown) {
  const close = vi.fn();
  await happen('notificationclick', { notification: { close, data: path === undefined ? undefined : { path } } });
  expect(close).toHaveBeenCalled();
}

beforeEach(() => {
  handlers = {};
  shown = [];
  tabs = [];
  openWindow = vi.fn(async () => {});
  server.mockReset().mockImplementation(async () => Response.json(true));
  vi.stubGlobal('fetch', server);
  const self = {
    location: { origin: SITE, href: `${SITE}/push-sw.js?${new URLSearchParams({ api: API, key: 'public-key' })}` },
    addEventListener: (type: string, handler: Handler) => { handlers[type] = handler; },
    skipWaiting: vi.fn(),
    registration: { showNotification: async (title: string, options: Shown['options']) => { shown.push({ title, options }); } },
    clients: { matchAll: async () => tabs, openWindow },
  };
  new Function('self', code)(self);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the worker', () => {
  it('never stands between the site and the network', () => {
    expect(Object.keys(handlers).sort()).toEqual(['install', 'notificationclick', 'push']);
    expect(code).not.toMatch(/caches|importScripts/);
  });

  it('shows the notice as it came', async () => {
    await happen('push', notice({ title: 'Tu conductor llegó', body: 'Luis te espera', path: '/track/1' }));
    expect(shown).toEqual([expect.objectContaining({
      title: 'Tu conductor llegó',
      options: expect.objectContaining({ body: 'Luis te espera', data: { path: '/track/1' } }),
    })]);
  });

  it('asks first whether it may, with the id in the body and not in the address', async () => {
    await happen('push', notice(PRIVATE));
    expect(server).toHaveBeenCalledTimes(1);
    const [url, init] = server.mock.calls[0]!;
    expect(url).toBe(`${API}/rest/v1/rpc/is_web_push_current`);
    expect([init.method, init.body]).toEqual(['POST', JSON.stringify({ p_id: ID })]);
    expect(init.headers).toEqual({ apikey: 'public-key', 'Content-Type': 'application/json' });
  });

  // A notice that the push service had kept, after the person signed out on another device.
  const nothingOfAna = () => {
    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe('TriciGo');
    expect(shown[0]!.options.data.path).toBe('/notifications');
    for (const text of Object.values(PRIVATE)) expect(JSON.stringify(shown)).not.toContain(text);
  };

  it.each<[string, () => Promise<Response>]>([
    ['the sign-in ended', async () => Response.json(false)],
    ['the server fails', async () => Response.json({ message: 'x' }, { status: 500 })],
    ['the server fails with a yes', async () => Response.json(true, { status: 500 })],
    ['the answer is another thing', async () => Response.json({ ok: true })],
    ['the answer is not JSON', async () => new Response('<html>')],
    ['there is no connection', async () => { throw new TypeError('Failed to fetch'); }],
  ])('shows nothing of the person when %s', async (_name, answer) => {
    server.mockImplementation(answer);
    await happen('push', notice(PRIVATE));
    nothingOfAna();
  });

  it('nor when the notice does not say whose it is', async () => {
    server.mockImplementation(async (_url, init) => Response.json('p_id' in (JSON.parse(init.body as string) as object)));
    await happen('push', event(PRIVATE));
    nothingOfAna();
  });

  it('a server that never answers does not leave the browser with nothing to show', async () => {
    vi.useFakeTimers();
    server.mockImplementation(() => new Promise(() => {}));
    const done = happen('push', notice(PRIVATE));
    await vi.advanceTimersByTimeAsync(3000);
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(7000);
    await done;
    nothingOfAna();
  });

  it('the same notice twice is one on the screen; another one is not', async () => {
    await happen('push', notice({ title: 'Ana', body: 'Hola', path: '/chat/1' }));
    await happen('push', notice({ title: 'Ana', body: 'Hola', path: '/chat/1' }));
    await happen('push', notice({ title: 'Ana', body: 'Ya bajo', path: '/chat/1' }));
    const [one, again, other] = shown.map((s) => s.options.tag);
    expect(again).toBe(one);
    expect(other).not.toBe(one);
  });

  it.each([
    ['empty', { data: null }],
    ['not JSON', { data: { json: () => { throw new SyntaxError('x'); } } }],
    ['null', event(null)],
  ])('shows something also when it is %s, or the browser takes the permission away', async (_name, sent) => {
    await happen('push', sent);
    expect(shown).toEqual([expect.objectContaining({ title: 'TriciGo', options: expect.objectContaining({ data: { path: '/notifications' } }) })]);
  });

  it('a press opens the page of the notice', async () => {
    tabs = [{ url: `${SITE}/book`, focus: vi.fn() }];
    await press('/track/1');
    expect(openWindow).toHaveBeenCalledWith(`${SITE}/track/1`);
    // What the person was doing in the other tab stays.
    expect(tabs[0]!.focus).not.toHaveBeenCalled();
  });

  it('or goes to the tab that already has it', async () => {
    tabs = [{ url: `${SITE}/book`, focus: vi.fn() }, { url: `${SITE}/track/1`, focus: vi.fn() }];
    await press('/track/1');
    expect(tabs[1]!.focus).toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  // The server only builds pages of the site (noticePath). The worker looks again.
  it.each([
    '/track/1?x=2#y', '/wallet?gift=1', '/', '//evil.example', '/\\evil.example', '/\t/evil.example', '/a/..//evil.example', '/a\\b', '/a\tb',
    'https://evil.example', 'javascript:alert(1)', 'track/1', '', null, undefined, 7,
  ])('opens %j only if the site would after a login', async (path) => {
    await press(path);
    expect(openWindow).toHaveBeenCalledWith(SITE + (safeInternalPath(path as string) ?? '/notifications'));
  });
});

describe('its headers', () => {
  const { buildCustomRoute } = createRequire(import.meta.url)('next/dist/lib/build-custom-route.js') as {
    buildCustomRoute: (type: 'header', route: { source: string }) => { regex: string };
  };

  it('is JavaScript, never kept on the way, and the policy of the site lets it run', async () => {
    const sent: Record<string, string> = {};
    for (const rule of await nextConfig.headers!()) {
      if (!new RegExp(buildCustomRoute('header', rule).regex).test('/push-sw.js')) continue;
      for (const { key, value } of rule.headers) sent[key] = value;
    }
    // nosniff is on: a browser does not run a worker that says to be anything else.
    expect(sent['Content-Type']).toMatch(/^application\/javascript/);
    expect(sent['Cache-Control']).toContain('no-store');
    expect(sent['Content-Security-Policy']).toMatch(/worker-src 'self'/);
    // What it may ask: the policy of a worker is the one of its own file.
    expect(sent['Content-Security-Policy']).toMatch(/connect-src [^;]*https:\/\/\*\.supabase\.co/);
  });
});
