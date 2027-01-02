import { readFileSync } from 'node:fs';
import { createDecipheriv, createECDH, hkdfSync } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationHref } from '../../../apps/web/src/lib/inboxLink';
import { newVapidKeys } from '../../../scripts/web-push/generate-vapid-keys.mjs';
import { encryptNotice, isPushServiceUrl, loadVapid, noticePath, noticeText, sendToBrowsers } from './web-push';

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'));
const env: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const name of Object.keys(env)) delete env[name];
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A browser with a subscription: what it gives to the site, and how it reads a notice. */
function newBrowser() {
  const pair = createECDH('prime256v1');
  pair.generateKeys();
  const shared16 = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
  return {
    p256dh: pair.getPublicKey('base64url'),
    auth: shared16.toString('base64url'),
    /** RFC 8291 from the other side, with Node's own crypto. */
    read(body: Uint8Array): { title: string; body: string; path: string; id: string } {
      const message = Buffer.from(body);
      const salt = message.subarray(0, 16);
      const sender = message.subarray(21, 21 + message[20]!);
      const sealed = message.subarray(21 + message[20]!);
      const info = Buffer.concat([Buffer.from('WebPush: info\0'), pair.getPublicKey(), sender]);
      const input = Buffer.from(hkdfSync('sha256', pair.computeSecret(sender), shared16, info, 32));
      const contentKey = Buffer.from(hkdfSync('sha256', input, salt, 'Content-Encoding: aes128gcm\0', 16));
      const iv = Buffer.from(hkdfSync('sha256', input, salt, 'Content-Encoding: nonce\0', 12));
      const open = createDecipheriv('aes-128-gcm', contentKey, iv);
      open.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
      expect(plain.at(-1)).toBe(2);
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
}

describe('encryption', () => {
  // RFC 8291, section 5 and appendix A: made-up values that the RFC publishes.
  it('gives the message of the RFC for the values of the RFC', async () => {
    const senderPoint = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
    const senderNumber = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
    const browserPoint = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
    const browserSixteen = 'BTBZMqHH6r4Tts7J_aSIgg';
    const point = Buffer.from(senderPoint, 'base64url');
    const curve = { name: 'ECDH', namedCurve: 'P-256' };
    const sender = {
      publicKey: await crypto.subtle.importKey('raw', point, curve, true, []),
      privateKey: await crypto.subtle.importKey('jwk', {
        kty: 'EC', crv: 'P-256', d: senderNumber,
        x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'),
      }, curve, false, ['deriveBits']),
    };
    const body = await encryptNotice(
      'When I grow up, I want to be a watermelon',
      { p256dh: browserPoint, auth: browserSixteen },
      { salt: bytes('DGv6ra1nlYgDCS1FRnbzlw'), sender },
    );
    expect(Buffer.from(body).toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_'
      + 'yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('never uses the same salt or the same key twice', async () => {
    const browser = newBrowser();
    const [one, two] = await Promise.all([encryptNotice('{"a":1}', browser), encryptNotice('{"a":1}', browser)]);
    expect(browser.read(one!)).toEqual(browser.read(two!));
    expect(Buffer.from(one!.subarray(0, 16)).equals(Buffer.from(two!.subarray(0, 16)))).toBe(false);
    expect(Buffer.from(one!.subarray(21, 86)).equals(Buffer.from(two!.subarray(21, 86)))).toBe(false);
  });
});

describe('the keys of the project', () => {
  it('a new pair works', async () => {
    Object.assign(env, newVapidKeys());
    expect((await loadVapid())?.publicKey).toBe(env.VAPID_PUBLIC_KEY);
  });

  it.each([
    ['none', () => ({})],
    ['only the public one', () => ({ VAPID_PUBLIC_KEY: newVapidKeys().VAPID_PUBLIC_KEY })],
    ['only the private one', () => ({ VAPID_PRIVATE_KEY: newVapidKeys().VAPID_PRIVATE_KEY })],
  ])('%s: off, without a word', async (_name, keys) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.assign(env, keys());
    expect(await loadVapid()).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it.each([
    ['two halves of different pairs', () => ({ ...newVapidKeys(), VAPID_PRIVATE_KEY: newVapidKeys().VAPID_PRIVATE_KEY })],
    ['something else', () => ({ VAPID_PUBLIC_KEY: 'hello', VAPID_PRIVATE_KEY: 'there' })],
  ])('%s: off, and the log says so without the values', async (_name, keys) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.assign(env, keys());
    expect(await loadVapid()).toBeNull();
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain(env.VAPID_PRIVATE_KEY);
  });
});

// Node refuses to import the halves of two pairs, and Deno does not: there, the signature is what tells.
it('a pair whose signature does not verify is off', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(crypto.subtle, 'verify').mockResolvedValue(false);
  Object.assign(env, newVapidKeys());
  expect(await loadVapid()).toBeNull();
});

describe('where this server writes to', () => {
  const cases = readFileSync(new URL('../../tests/00878/endpoints.psv', import.meta.url), 'utf8')
    .trim().split('\n').map((line) => line.split('|') as [string, string]);

  it.each(cases)('%s: %s', (taken, endpoint) => {
    expect(isPushServiceUrl(endpoint)).toBe(taken === 'yes');
  });
});

describe('the page a notice opens', () => {
  const RIDE = '11111111-1111-4111-8111-111111111111';
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const cases: [string | undefined, Record<string, unknown>][] = [
    ['ride', { ride_id: RIDE }],
    ['proximity', { ride_id: RIDE }],
    ['chat', { ride_id: RIDE }],
    ['delivery', { ride_id: RIDE }],
    ['ride', {}],
    ['payment', {}],
    ['wallet_recharge', {}],
    ['wallet_credit', { transfer_id: OTHER }],
    ['promo', { deep_link: 'https://evil.example' }],
    ['campaign', {}],
    ['announcement', {}],
    ['blog', {}],
    ['news', {}],
    ['system', {}],
    ['dispute_update', { event: 'dispute_opened', dispute_id: OTHER, ride_id: RIDE, respondent: 'rider' }],
    ['dispute_update', { event: 'dispute_opened', dispute_id: OTHER, ride_id: RIDE, respondent: 'driver' }],
    ['dispute_update', { ride_id: RIDE }],
    ['lost_item', { ride_id: RIDE }],
    [undefined, { type: 'support_ticket', ticket_id: OTHER }],
    [undefined, { type: 'business_invitation' }],
    [undefined, { type: 'fleet_update' }],
    [undefined, {}],
  ];

  it.each(cases)('category %s with %j: the same as its row in the inbox', (category, data) => {
    const row = { type: category ?? 'system', data: { ...data, ...(category ? { type: category } : {}) } };
    const inbox = notificationHref(row as unknown as Parameters<typeof notificationHref>[0]);
    // What has no page opens the home from the inbox, where its text was just read: a notice opens the inbox.
    expect(noticePath(category, row.data)).toBe(inbox === '/' ? '/notifications' : inbox);
  });

  it('an id that is not one never gets into the address', () => {
    expect(noticePath('ride', { ride_id: '../../wallet?x=' })).toBe('/notifications');
    expect(noticePath('wallet_credit', { transfer_id: '//evil.example' })).toBe('/wallet');
    expect(noticePath(undefined, { type: 'support_ticket', ticket_id: 'x' })).toBe('/notifications');
  });
});

describe('what a notice says', () => {
  it('the title, the text, the page and the subscription, as they are', () => {
    expect(JSON.parse(noticeText('Tu conductor llegó', 'Luis te espera 🚕', '/track/1', 'id-1')))
      .toEqual({ title: 'Tu conductor llegó', body: 'Luis te espera 🚕', path: '/track/1', id: 'id-1' });
  });

  it.each(['á'.repeat(5000), '🚕'.repeat(5000), '"\n'.repeat(5000)])('a text that does not fit is cut, not lost', async (long) => {
    const text = noticeText('Título', long, '/book', 'id-1');
    expect((await encryptNotice(text, newBrowser())).length).toBeLessThanOrEqual(4096);
    const { body, path, id } = JSON.parse(text) as { body: string; path: string; id: string };
    expect([path, id]).toEqual(['/book', 'id-1']);
    expect(body.length).toBeGreaterThan(300);
    expect(body.endsWith('…') && long.startsWith(body.slice(0, -1))).toBe(true);
  });
});

describe('sending', () => {
  type Row = { id: string; endpoint: string; p256dh: string; auth: string };
  const ANA = 'u-ana';
  let rows: Row[];
  let readError: { message: string } | null;
  let reads: string[][];
  let forgotten: string[];
  const db = {
    from: (table: string) => {
      expect(table).toBe('web_push_subscriptions');
      return {
        select: () => ({
          in: async (_col: string, ids: string[]) => { reads.push(ids); return { data: readError ? null : rows, error: readError }; },
          eq: (_col: string, id: string) => ({
            maybeSingle: async () => ({ data: readError ? null : rows.find((row) => row.id === id) ?? null, error: readError }),
          }),
        }),
        delete: () => ({ in: async (_col: string, ids: string[]) => { forgotten.push(...ids); return { error: null }; } }),
      };
    },
  } as unknown as Parameters<typeof sendToBrowsers>[0];
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const logs = () => JSON.stringify([...vi.mocked(console.info).mock.calls, ...vi.mocked(console.warn).mock.calls]);
  const notice = { title: 'Hola', body: 'Cuerpo', category: 'ride', data: { type: 'ride' } as Record<string, unknown> };

  function subscribed(id: string, endpoint = `https://fcm.googleapis.com/fcm/send/${id}`) {
    const browser = newBrowser();
    rows.push({ id, endpoint, p256dh: browser.p256dh, auth: browser.auth });
    return browser;
  }

  beforeEach(() => {
    rows = [];
    readError = null;
    reads = [];
    forgotten = [];
    Object.assign(env, newVapidKeys());
    fetchMock.mockReset().mockImplementation(async () => new Response(null, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('writes to every browser, and only each one can read its own', async () => {
    const phone = subscribed('a');
    const desk = subscribed('b', 'https://web.push.apple.com/b');
    await sendToBrowsers(db, [ANA], { ...notice, data: { type: 'ride', ride_id: '11111111-1111-4111-8111-111111111111' } });
    expect(reads).toEqual([[ANA]]);
    const sent = new Map(fetchMock.mock.calls.map(([url, init]) => [url, init]));
    expect(phone.read(sent.get(rows[0]!.endpoint)!.body as Uint8Array))
      .toEqual({ title: 'Hola', body: 'Cuerpo', path: '/track/11111111-1111-4111-8111-111111111111', id: 'a' });
    expect(desk.read(sent.get(rows[1]!.endpoint)!.body as Uint8Array).id).toBe('b');
    expect(() => desk.read(sent.get(rows[0]!.endpoint)!.body as Uint8Array)).toThrow();
  });

  it('signs for the push service it writes to (RFC 8292), and signs once for the next ones', async () => {
    subscribed('a', 'https://web.push.apple.com/a');
    subscribed('b', 'https://fcm.googleapis.com/fcm/send/b');
    await sendToBrowsers(db, [ANA], notice);
    await sendToBrowsers(db, [ANA], notice);
    const signed = fetchMock.mock.calls.map(([url, init]) => [url, (init.headers as Record<string, string>).Authorization] as const);
    for (const [url, header] of signed) {
      const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header!)!;
      expect(k).toBe(env.VAPID_PUBLIC_KEY);
      const [head, claims, signature] = token!.split('.') as [string, string, string];
      const said = JSON.parse(Buffer.from(claims, 'base64url').toString());
      expect(said.aud).toBe(new URL(url).origin);
      expect(said.sub).toBe('mailto:soporte@tricigo.com');
      // A push service refuses more than 24 hours.
      expect(said.exp - Date.now() / 1000).toBeGreaterThan(0);
      expect(said.exp - Date.now() / 1000).toBeLessThan(24 * 3600);
      const verifier = await crypto.subtle.importKey('raw', bytes(k!), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, bytes(signature), Buffer.from(`${head}.${claims}`))).toBe(true);
    }
    expect(new Set(signed.map(([, header]) => header)).size).toBe(2);
  });

  it('a notice about the ride under way is urgent and short-lived; a promotion is not', async () => {
    subscribed('a');
    await sendToBrowsers(db, [ANA], notice);
    await sendToBrowsers(db, [ANA], { ...notice, category: 'promo', data: { type: 'promo' } });
    const [ride, promo] = fetchMock.mock.calls.map(([, init]) => init.headers as Record<string, string>);
    expect([ride!.Urgency, ride!.TTL]).toEqual(['high', '900']);
    expect([promo!.Urgency, promo!.TTL]).toEqual(['normal', '86400']);
    expect(ride!['Content-Encoding']).toBe('aes128gcm');
  });

  it('without the keys it does not even ask who has a browser', async () => {
    delete env.VAPID_PRIVATE_KEY;
    subscribed('a');
    await sendToBrowsers(db, [ANA], notice);
    expect(reads).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a ride offer', { ...notice, category: 'ride_offer', data: { type: 'ride_offer' } }],
    ['«conéctate»', { ...notice, category: 'ride_matching', data: { type: 'ride_matching', reason: 'driver_reactivation' } }],
  ])('%s is for the driver app', async (_name, forDrivers) => {
    subscribed('a');
    await sendToBrowsers(db, [ANA], forDrivers);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([404, 410])('forgets a browser that is gone (%i), and only that one', async (status) => {
    subscribed('a');
    subscribed('b');
    fetchMock.mockImplementation(async (url) => new Response(null, { status: url.endsWith('/a') ? status : 201 }));
    await sendToBrowsers(db, [ANA], notice);
    expect(forgotten).toEqual(['a']);
  });

  it.each([400, 403, 413])('keeps one that was refused for another reason (%i)', async (status) => {
    subscribed('a');
    fetchMock.mockImplementation(async () => new Response(null, { status }));
    await sendToBrowsers(db, [ANA], notice);
    expect(forgotten).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logs()).toContain(`errors=${status}`);
  });

  /** The push service is busy, and `meanwhile` happens before the second try. */
  async function busy(status: number, meanwhile: () => void = () => {}) {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    subscribed('a');
    fetchMock.mockImplementation(async () => new Response(null, { status }));
    const sending = sendToBrowsers(db, [ANA], notice);
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    meanwhile();
    await vi.runAllTimersAsync();
    await sending;
  }

  it.each([429, 503])('tries once more when the push service is busy (%i)', async (status) => {
    await busy(status);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['signed out', () => { rows = []; }],
    ['signed in again and turned them on, which makes another subscription', () => { rows = []; subscribed('b', 'https://fcm.googleapis.com/fcm/send/a'); }],
    ['may have signed out: the table does not answer', () => { readError = { message: 'timeout' }; }],
  ])('not when the person %s meanwhile', async (_name, meanwhile) => {
    await busy(429, meanwhile);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logs()).toContain('sent=0 failed=1 gone=0 errors=ended');
    expect(forgotten).toEqual([]);
  });

  it('a push service that cannot be reached takes nobody down, and no log has an address', async () => {
    subscribed('a');
    const other = subscribed('b');
    fetchMock.mockImplementation(async (url) => {
      // What Deno says: the message has the address.
      if (url.endsWith('/a')) throw new TypeError(`error sending request for url (${url})`);
      return new Response(null, { status: 201 });
    });
    await sendToBrowsers(db, [ANA], notice);
    expect(other.read(fetchMock.mock.calls.find(([url]) => url.endsWith('/b'))![1].body as Uint8Array).title).toBe('Hola');
    expect(logs()).toContain('sent=1 failed=1');
    expect(logs()).not.toContain('fcm.googleapis.com');
    for (const row of rows) expect(logs()).not.toContain(row.auth);
  });

  it('never writes to an address that is not a push service, whatever the table says', async () => {
    subscribed('a', 'https://169.254.169.254/latest');
    await sendToBrowsers(db, [ANA], notice);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not follow a redirect', async () => {
    subscribed('a');
    await sendToBrowsers(db, [ANA], notice);
    expect(fetchMock.mock.calls[0]![1].redirect).toBe('error');
  });

  it('a failed read is a line in the log', async () => {
    subscribed('a');
    readError = { message: 'relation does not exist' };
    await expect(sendToBrowsers(db, [ANA], notice)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logs()).toContain('relation does not exist');
  });
});
