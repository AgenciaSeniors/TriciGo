import { createHmac } from 'node:crypto';
import { createServer, connect as dial, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { probeTunnel, type TunnelConn } from './netopia-tunnel-probe';

// Real sockets: a server of this file plays squid, and the connection is Deno's over node:net.
const SECRET = 'test-only-tunnel-secret';
const NOW = Date.parse('2027-01-02T12:00:00.900Z');
const servers: Server[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  sockets.splice(0).forEach((s) => s.destroy());
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))));
});

async function squid(answer: (request: string, socket: Socket) => void): Promise<number> {
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    let request = '';
    socket.on('data', (data) => {
      request += data.toString();
      if (request.endsWith('\r\n\r\n')) answer(request, socket);
    });
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  return (server.address() as { port: number }).port;
}

/** Deno.connect, over node:net. */
function denoConnect({ hostname, port }: { hostname: string; port: number }): Promise<TunnelConn> {
  return new Promise((resolve, reject) => {
    const socket = dial(port, hostname);
    sockets.push(socket);
    socket.once('error', reject);
    socket.once('connect', () => {
      const chunks = socket[Symbol.asyncIterator]();
      resolve({
        read: async (into) => {
          const { done, value } = await chunks.next();
          if (done) return null;
          into.set(value as Uint8Array);
          return (value as Uint8Array).length;
        },
        write: (from) => new Promise((ok, no) => socket.write(from, (e) => (e ? no(e) : ok(from.length)))),
        close: () => socket.destroy(),
      });
    });
  });
}
const probe = (port: number, more: Partial<Parameters<typeof probeTunnel>[0]> = {}) =>
  probeTunnel({ host: '127.0.0.1', port, secret: SECRET, connect: denoConnect, nowMs: NOW, timeoutMs: 2000, ...more });

/** What ops/squid/hmac_auth.sh accepts: an expiry still ahead, signed with the secret. */
function accepts(request: string, secret: string): boolean {
  const basic = /^Proxy-Authorization: Basic (\S+)\r$/m.exec(request)?.[1] ?? '';
  const [username, password] = Buffer.from(basic, 'base64').toString().split(':');
  return /^[0-9]{10,}$/.test(username) && Number(username) >= Math.floor(NOW / 1000)
    && password === createHmac('sha256', secret).update(username).digest('hex');
}
const asSquid = (secret: string) => (request: string, socket: Socket) =>
  socket.write(accepts(request, secret) ? 'HTTP/1.1 200 Connection established\r\n\r\n' : 'HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');

describe('the tunnel of the payments, from outside', () => {
  it('is ok when squid takes the token and reaches the card page', async () => {
    const asked: string[] = [];
    const port = await squid((request, socket) => { asked.push(request); asSquid(SECRET)(request, socket); });
    expect(await probe(port)).toEqual({ state: 'ok', http: '200' });
    expect(asked).toHaveLength(1);
    expect(asked[0].split('\r\n').slice(0, 2)).toEqual(['CONNECT secure.mobilpay.ro:443 HTTP/1.1', 'Host: secure.mobilpay.ro:443']);
  });

  it('is a matter of settings when the two secrets are not the same', async () => {
    expect(await probe(await squid(asSquid('another-secret')))).toEqual({ state: 'config', http: '407' });
  });

  it.each([
    ['HTTP/1.1 403 Forbidden', 'config', '403'],
    ['HTTP/1.1 503 Service Unavailable', 'upstream', '503'],
    ['HTTP/1.0 504 Gateway Timeout', 'upstream', '504'],
    ['SSH-2.0-OpenSSH_9.6', 'down', 'other'],
    ['HTTP/1.1 2000 Nonsense', 'down', 'other'],
  ])('reads «%s» as %s', async (line, state, http) => {
    expect(await probe(await squid((_request, socket) => socket.write(`${line}\r\n\r\n`)))).toEqual({ state, http });
  });

  it('joins an answer that arrives in pieces', async () => {
    const port = await squid((_request, socket) => {
      socket.write('HTTP/1.1 2');
      setTimeout(() => socket.write('00 Connection established\r\n\r\n'), 40);
    });
    expect(await probe(port)).toEqual({ state: 'ok', http: '200' });
  });

  it('is down when nobody listens at the port', async () => {
    const port = await squid(() => {});
    await new Promise((done) => servers.pop()!.close(done));
    expect(await probe(port)).toEqual({ state: 'down', http: '000' });
  });

  // A firewall that drops instead of refusing: the connection never ends, and may open when nobody waits for it.
  it('is down when the port never answers, and closes what opens late', async () => {
    let open: (conn: TunnelConn) => void = () => {};
    let closed = 0;
    const connect = () => new Promise<TunnelConn>((resolve) => { open = resolve; });
    expect(await probe(1, { connect, timeoutMs: 60 })).toEqual({ state: 'down', http: '000' });
    open({ read: async () => null, write: async (b) => b.length, close: () => { closed += 1; } });
    await new Promise((later) => setTimeout(later, 20));
    expect(closed).toBe(1);
  });

  it.each([
    ['says nothing', () => {}, 'timeout'],
    ['hangs up', (_request: string, socket: Socket) => { socket.end(); }, 'closed'],
  ])('tells apart a squid that %s', async (_what, answer, http) => {
    expect(await probe(await squid(answer), { timeoutMs: 300 })).toEqual({ state: 'down', http });
  });

  it('closes the connection it opened, whatever the answer', async () => {
    const hungUp: Promise<unknown>[] = [];
    const port = await squid((request, socket) => {
      hungUp.push(new Promise((done) => socket.once('close', done)));
      asSquid(SECRET)(request, socket);
    });
    await probe(port);
    await Promise.all(hungUp);
    expect(hungUp).toHaveLength(1);
  });

  it('tries nothing without the secret', async () => {
    const connect = () => { throw new Error('it must not connect'); };
    expect(await probe(1, { secret: '', connect })).toEqual({ state: 'config', http: '-' });
  });
});
