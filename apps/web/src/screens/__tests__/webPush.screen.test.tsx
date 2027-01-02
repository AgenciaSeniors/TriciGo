// ============================================================
// The notices of this browser in /profile/settings (TG-18), and the session
// they belong to. jsdom has no push, so a browser with it is made here: the
// permission, the worker and the subscription. The server side is the one of
// 00878: one address per session, each function for the session of the token
// that asks, and turning off is of one address.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

import SettingsPage from '@/app/profile/settings/page';
import { I18nProvider } from '@/app/providers';
import { turnOffWebPush, turnOnWebPush } from '@/lib/webPush';

const OWNER_KEY = 'tricigo_push_session';
/** 65 bytes, as a point of P-256. */
const keyOf = (fill: number) => Buffer.from([4, ...new Array(64).fill(fill)]).toString('base64url');

let backend: FakeSupabase;
/** endpoint -> the session it is of. */
let onServer: Map<string, string>;
let serverKey: string | null;
let failing: Set<string>;

let permission: NotificationPermission;
/** What the person answers to the browser. */
let answer: NotificationPermission;
let asked: number;
let address: { endpoint: string; key: string } | null;
let addresses: number;
let closed: number;
let worker: string | null;
/** The next address to be given up takes this long. */
let slow: Promise<void> | undefined;

const sessionOf = (req: FakeRequest): string =>
  (JSON.parse(Buffer.from(req.headers.authorization!.split('.')[1]!, 'base64url').toString()) as { session_id: string }).session_id;

function unregister(req: FakeRequest): Response {
  if (failing.has('unregister')) return json({ message: 'boom' }, { status: 500 });
  const { p_endpoint } = req.body as { p_endpoint: string };
  if (onServer.get(p_endpoint) === sessionOf(req)) onServer.delete(p_endpoint);
  return new Response(null, { status: 204 });
}

function subscription() {
  if (!address) return null;
  const { endpoint, key } = address;
  return {
    endpoint,
    options: { applicationServerKey: new Uint8Array(Buffer.from(key, 'base64url')).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'point', auth: 'sixteen' } }),
    unsubscribe: async () => {
      if (failing.has('unsubscribe')) throw new Error('push service not reachable');
      const wait = slow;
      slow = undefined;
      await wait;
      if (address?.endpoint === endpoint) address = null;
      return true;
    },
  };
}

const registration = {
  pushManager: {
    getSubscription: async () => subscription(),
    subscribe: async ({ applicationServerKey }: { applicationServerKey: Uint8Array }) => {
      if (failing.has('subscribe')) throw new DOMException('push service error', 'AbortError');
      address = { endpoint: `https://fcm.googleapis.com/fcm/send/${(addresses += 1)}`, key: Buffer.from(applicationServerKey).toString('base64url') };
      return subscription();
    },
  },
  getNotifications: async () => [{ close: () => { closed += 1; } }],
};

function withPush() {
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    get permission() { return permission; },
    requestPermission: async () => { asked += 1; permission = answer; return answer; },
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register: async (url: string, { scope }: { scope: string }) => { worker = `${url} ${scope}`; return registration; },
      get ready() { return Promise.resolve(registration); },
      getRegistration: async () => (worker ? registration : undefined),
    },
  });
}

beforeEach(async () => {
  localStorage.clear();
  onServer = new Map();
  serverKey = keyOf(1);
  failing = new Set();
  permission = 'default';
  answer = 'granted';
  asked = 0;
  address = null;
  addresses = 0;
  closed = 0;
  worker = null;
  slow = undefined;
  withPush();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.spyOn(console, 'error').mockImplementation(() => {});

  backend = installFakeSupabase();
  await backend.signIn({ id: 'u-ana', sessionId: 's-ana' });
  const broken = (name: string) => failing.has(name);
  backend.onFunction('send-push', (req) => {
    expect(req.method).toBe('GET');
    if (broken('key')) throw new TypeError('Failed to fetch');
    return broken('old function') ? json({ error: 'Forbidden: admin role required' }, { status: 403 }) : json({ vapid_public_key: serverKey });
  });
  backend.onPath('/rest/v1/rpc/register_web_push', (req) => {
    if (broken('register')) return json({ message: 'boom' }, { status: 500 });
    const { p_endpoint } = req.body as { p_endpoint: string };
    for (const [endpoint, session] of onServer) if (endpoint === p_endpoint || session === sessionOf(req)) onServer.delete(endpoint);
    onServer.set(p_endpoint, sessionOf(req));
    return new Response(null, { status: 204 });
  });
  backend.onPath('/rest/v1/rpc/unregister_web_push', unregister);
  backend.onPath('/rest/v1/rpc/is_web_push_on', (req) => json(onServer.get((req.body as { p_endpoint: string }).p_endpoint) === sessionOf(req)));
  backend.onPath('/rest/v1/rpc/ensure_notification_preferences', () => json({ id: 'np', user_id: 'u-ana', ride_updates: true }));
  backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ id: 'u-ana', full_name: 'Ana', phone: '+5355550100' }]));
  backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: 'cp', user_id: 'u-ana', default_payment_method: 'cash' }]));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

const theSwitch = () => getButton(tr('web:push.switch'));
const isOn = () => theSwitch().getAttribute('aria-checked') === 'true';
const open = async () => {
  const screen = await renderScreen(SettingsPage);
  await waitFor(() => getButton(tr('profile.notif_rides')));
  return screen;
};
async function openWithSwitch() {
  const screen = await open();
  await waitFor(theSwitch);
  return screen;
}
async function turnOn() {
  const screen = await openWithSwitch();
  await press(theSwitch());
  await waitFor(() => { if (!isOn() || theSwitch().getAttribute('aria-disabled')) throw new Error('not on yet'); });
  return screen;
}

describe('the switch', () => {
  it('opening the page asks nothing and leaves nothing in the browser', async () => {
    await openWithSwitch();
    expect(isOn()).toBe(false);
    expect([asked, worker, address, localStorage.getItem(OWNER_KEY)]).toEqual([0, null, null, null]);
  });

  it('a press asks the browser and turns them on for this session', async () => {
    await turnOn();
    expect(asked).toBe(1);
    const [url, scope] = worker!.split(' ');
    expect([new URL(url!, 'https://tricigo.com').pathname, scope]).toEqual(['/push-sw.js', '/']);
    // What the worker asks with: it has no session and no configuration.
    expect(Object.fromEntries(new URL(url!, 'https://tricigo.com').searchParams))
      .toEqual({ api: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY });
    expect(address!.key).toBe(serverKey);
    expect([...onServer]).toEqual([[address!.endpoint, 's-ana']]);
  });

  it('it is still on when the person comes back', async () => {
    await (await turnOn()).unmount();
    await openWithSwitch();
    expect(isOn()).toBe(true);
  });

  it('another press turns them off, here and on the server', async () => {
    await turnOn();
    await press(theSwitch());
    await waitFor(() => { if (isOn()) throw new Error('still on'); });
    expect([address, onServer.size, localStorage.getItem(OWNER_KEY), closed]).toEqual([null, 0, null, 1]);
  });

  it('changes no category, SMS nor e-mail', async () => {
    await turnOn();
    expect(backend.requests.filter((r) => r.method === 'PATCH')).toEqual([]);
  });

  it('the address never goes in a URL', async () => {
    await turnOn();
    await press(theSwitch());
    await flush();
    expect(backend.requests.map((r) => decodeURIComponent(r.path)).join(' ')).not.toContain('fcm.googleapis.com');
  });

  it('a no of the person is said, and there is nothing to press any more', async () => {
    await openWithSwitch();
    answer = 'denied';
    await press(theSwitch());
    await waitFor(() => expect(screenText()).toContain(tr('web:push.blocked')));
    expect(queryAllButtons(tr('web:push.switch'))).toEqual([]);
    expect([worker, onServer.size]).toEqual([null, 0]);
  });

  it('closing the question leaves them off, and says so', async () => {
    await openWithSwitch();
    answer = 'default';
    await press(theSwitch());
    await waitFor(() => expect(screenText()).toContain(tr('web:push.dismissed')));
    expect(isOn()).toBe(false);
  });

  it.each(['subscribe', 'register'])('a failure leaves nothing half done (%s)', async (step) => {
    await openWithSwitch();
    failing.add(step);
    await press(theSwitch());
    await waitFor(() => expect(screenText()).toContain(tr('web:push.on_error')));
    expect(isOn()).toBe(false);
    expect([address, onServer.size, localStorage.getItem(OWNER_KEY)]).toEqual([null, 0, null]);
  });

  it('off without a connection: the browser gives up the address, and that is enough', async () => {
    await turnOn();
    failing.add('unregister');
    await press(theSwitch());
    await waitFor(() => { if (isOn()) throw new Error('still on'); });
    expect(address).toBeNull();
    expect(screenText()).not.toContain(tr('web:push.off_error'));
  });

  it('and the other way round: the server let go and the browser could not', async () => {
    await turnOn();
    failing.add('unsubscribe');
    await press(theSwitch());
    await waitFor(() => { if (isOn()) throw new Error('still on'); });
    expect(onServer.size).toBe(0);
    expect(screenText()).not.toContain(tr('web:push.off_error'));
  });

  it('says so when neither side let go', async () => {
    await turnOn();
    failing.add('unregister').add('unsubscribe');
    await press(theSwitch());
    await waitFor(() => expect(screenText()).toContain(tr('web:push.off_error')));
    expect(isOn()).toBe(true);
  });

  it('and when this browser did not even say which address to turn off', async () => {
    await turnOn();
    navigator.serviceWorker.getRegistration = async () => { throw new DOMException('x', 'InvalidStateError'); };
    await press(theSwitch());
    await waitFor(() => expect(screenText()).toContain(tr('web:push.off_error')));
  });
});

// What a tab shares with the others: the address, the note of whose it is, and the server.
describe('two tabs', () => {
  const later = () => {
    let go!: () => void;
    return { done: new Promise<void>((resolve) => { go = resolve; }), go: () => go() };
  };
  const areOn = () => {
    expect(address).not.toBeNull();
    expect([...onServer]).toEqual([[address!.endpoint, 's-ana']]);
    expect(localStorage.getItem(OWNER_KEY)).toBe('s-ana');
  };

  it('a request to turn them off that arrives late takes nothing from the tab that turned them on again', async () => {
    await turnOnWebPush(serverKey!);
    const onTheWay = later();
    backend.onPath('/rest/v1/rpc/unregister_web_push', async (req) => { await onTheWay.done; return unregister(req); });
    const off = turnOffWebPush();
    await turnOnWebPush(serverKey!);
    areOn();
    onTheWay.go();
    await off;
    areOn();
  });

  it('one that is still giving up the address neither', async () => {
    await turnOnWebPush(serverKey!);
    const release = later();
    slow = release.done;
    const off = turnOffWebPush();
    await flush();
    const on = turnOnWebPush(serverKey!);
    await flush();
    release.go();
    await Promise.all([off, on]);
    areOn();
  });

  it('nor one that found them to be of an earlier session', async () => {
    localStorage.setItem(OWNER_KEY, 's-from-yesterday');
    worker = 'x';
    address = { endpoint: 'https://fcm.googleapis.com/fcm/send/old', key: keyOf(1) };
    const release = later();
    slow = release.done;
    const on = turnOnWebPush(serverKey!);
    await flush();
    await renderScreen(I18nProvider, { children: null });
    await flush();
    release.go();
    await on;
    await flush();
    areOn();
  });
});

describe('what is true now', () => {
  const settled = async (text: string) => { await open(); await waitFor(() => expect(screenText()).toContain(tr(text))); };
  const nothing = async () => {
    await open();
    await waitFor(() => { if (!backend.calls('send-push').length) throw new Error('not asked yet'); });
    await flush();
    expect(screenText()).not.toContain(tr('web:push.title'));
  };

  it('blocked from before: how to undo it, and no switch', async () => {
    permission = 'denied';
    await settled('web:push.blocked');
    expect(queryAllButtons(tr('web:push.switch'))).toEqual([]);
  });

  it('an iPhone in a tab: only from the home screen', async () => {
    vi.stubGlobal('PushManager', undefined);
    delete (window as { PushManager?: unknown }).PushManager;
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Version/18.5 Safari/604.1');
    await settled('web:push.home_screen');
  });

  it('another browser without them', async () => {
    delete (window as { PushManager?: unknown }).PushManager;
    await settled('web:push.unsupported');
  });

  it.each(['no keys', 'old function'])('a server that cannot send them: the page says nothing (%s)', async (why) => {
    if (why === 'no keys') serverKey = null;
    else failing.add(why);
    await nothing();
  });

  it('no connection: it says so and can be tried again', async () => {
    failing.add('key');
    await settled('web:push.load_error');
    failing.delete('key');
    await press(getButton(tr('retry')));
    await waitFor(theSwitch);
  });

  it('off when the server no longer has the address, or the keys of the project changed', async () => {
    await turnOn();
    onServer.clear();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => { if (isOn()) throw new Error('still on'); });
    await press(theSwitch());
    await waitFor(() => { if (!isOn()) throw new Error('not on again'); });
    serverKey = keyOf(2);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => { if (isOn()) throw new Error('on with the old keys'); });
    await press(theSwitch());
    await waitFor(() => expect(address!.key).toBe(keyOf(2)));
  });
});

describe('they go with the session', () => {
  const site = () => renderScreen(I18nProvider, { children: null });
  const gone = () => waitFor(() => expect([address, localStorage.getItem(OWNER_KEY)]).toEqual([null, null]));

  it('signing out gives up the address, from any page, and takes what was on the screen', async () => {
    await turnOn();
    await site();
    backend.onPath('/auth/v1/logout', () => new Response(null, { status: 204 }));
    await act(async () => { await backend.client.auth.signOut({ scope: 'local' }); });
    await gone();
    expect(closed).toBe(1);
  });

  it('without the note of whose they are nobody would turn them off at the end, so they count as off', async () => {
    await (await turnOn()).unmount();
    localStorage.removeItem(OWNER_KEY);
    await openWithSwitch();
    expect(isOn()).toBe(false);
  });

  it('another person signs in on this browser: they start with theirs off', async () => {
    await (await turnOn()).unmount();
    await site();
    await act(async () => { await backend.signIn({ id: 'u-beto', sessionId: 's-beto' }); });
    await gone();
    await openWithSwitch();
    expect(isOn()).toBe(false);
  });

  describe('from another visit', () => {
    beforeEach(() => {
      localStorage.setItem(OWNER_KEY, 's-from-yesterday');
      worker = 'x';
      address = { endpoint: 'https://fcm.googleapis.com/fcm/send/old', key: keyOf(1) };
      permission = 'granted';
    });

    it('with another session open', async () => {
      await site();
      await gone();
    });

    it('with nobody signed in', async () => {
      installFakeSupabase();
      await site();
      await gone();
    });

    it('not when the session could not be renewed for lack of a connection: it is still one', async () => {
      const { client } = installFakeSupabase();
      vi.spyOn(client.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: { name: 'AuthRetryableFetchError' } } as never);
      await site();
      await flush();
      expect(address).not.toBeNull();
    });
  });

  it('the same session keeps them, also when its token is renewed', async () => {
    await turnOn();
    await site();
    await act(async () => { await backend.signIn({ id: 'u-ana', sessionId: 's-ana' }); });
    await flush();
    expect(address).not.toBeNull();
    expect(localStorage.getItem(OWNER_KEY)).toBe('s-ana');
  });

  it('another account that signs in while they are being turned on gets nothing', async () => {
    await openWithSwitch();
    backend.onPath('/rest/v1/rpc/register_web_push', async (req) => {
      onServer.set((req.body as { p_endpoint: string }).p_endpoint, sessionOf(req));
      await backend.signIn({ id: 'u-beto', sessionId: 's-beto' });
      return new Response(null, { status: 204 });
    });
    await press(theSwitch());
    await waitFor(() => expect(address).toBeNull());
    expect(localStorage.getItem(OWNER_KEY)).toBeNull();
  });
});
