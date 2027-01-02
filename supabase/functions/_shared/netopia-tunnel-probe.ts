// Opens the payment tunnel the way a phone does: from the internet, at the address the apps get, with a token
// signed with the same secret (TG-491). The watchdog of the VPS tries it at 127.0.0.1, so it said "ok" for
// months with the port closed to everybody else.
//
// The address and the token mirror mint-netopia-proxy-credential, which is what the apps use.
// proxy-health/index.test.ts runs both functions and fails if they stop saying the same.

export const TUNNEL_DEFAULT_HOST = '187.77.214.236';
export const TUNNEL_DEFAULT_PORT = 13128;
const TOKEN_TTL_SECONDS = 600;
/** The host of NETOPIA's card page. Asking squid for it also proves that squid reaches NETOPIA. */
const TUNNEL_TARGET = 'secure.mobilpay.ro:443';
const TUNNEL_TIMEOUT_MS = 12_000;
const MAX_STATUS_LINE = 1024;

export type TunnelState = 'ok' | 'down' | 'upstream' | 'config';
export interface TunnelProbe {
  state: TunnelState;
  /** What squid answered, or why there is no answer: '-' (no secret, nothing was tried), '000' (the port did not
   *  open), 'timeout' (it opened and said nothing in time), 'closed' (it hung up) or 'other' (not a proxy). */
  http: string;
}
export interface TunnelConn {
  read(into: Uint8Array): Promise<number | null>;
  write(from: Uint8Array): Promise<number>;
  close(): void;
}
interface TunnelOptions {
  host: string;
  port: number;
  secret: string;
  connect: (address: { hostname: string; port: number }) => Promise<TunnelConn>;
  nowMs?: number;
  timeoutMs?: number;
}

async function tunnelToken(secret: string, nowMs: number): Promise<string> {
  const enc = new TextEncoder();
  const username = String(Math.floor(nowMs / 1000) + TOKEN_TTL_SECONDS);
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(username)));
  const password = Array.from(signature).map((b) => b.toString(16).padStart(2, '0')).join('');
  return btoa(`${username}:${password}`);
}

/** The first line of the answer, or null if the other side hung up before finishing it. */
async function readStatusLine(conn: TunnelConn): Promise<string | null> {
  const decoder = new TextDecoder();
  const chunk = new Uint8Array(512);
  let text = '';
  while (text.length < MAX_STATUS_LINE) {
    const n = await conn.read(chunk);
    if (n === null) return null;
    text += decoder.decode(chunk.subarray(0, n), { stream: true });
    const end = text.indexOf('\n');
    if (end >= 0) return text.slice(0, end).trim();
  }
  return text;
}

function verdict(line: string | null): TunnelProbe {
  if (line === null) return { state: 'down', http: 'closed' };
  const http = /^HTTP\/\d(?:\.\d)? (\d{3})\b/.exec(line)?.[1];
  if (!http) return { state: 'down', http: 'other' };
  if (http === '200') return { state: 'ok', http };
  // squid answers 5xx when it is the one that cannot reach NETOPIA. 407 is the token; 403, a rule of squid.conf.
  return { state: http.startsWith('5') ? 'upstream' : 'config', http };
}

/** Never throws, and never says the token or the secret: the answer goes to platform_config and to an email. */
export async function probeTunnel({ host, port, secret, connect, nowMs = Date.now(), timeoutMs = TUNNEL_TIMEOUT_MS }: TunnelOptions): Promise<TunnelProbe> {
  if (!secret) return { state: 'config', http: '-' };
  let conn: TunnelConn | null = null;
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const ask = async (): Promise<TunnelProbe> => {
    const token = await tunnelToken(secret, nowMs);
    const opened = await connect({ hostname: host, port });
    // It opened after the time was up: nobody is waiting for it any more.
    if (over) {
      opened.close();
      return { state: 'down', http: '000' };
    }
    conn = opened;
    const request = new TextEncoder().encode(
      `CONNECT ${TUNNEL_TARGET} HTTP/1.1\r\nHost: ${TUNNEL_TARGET}\r\nProxy-Authorization: Basic ${token}\r\n\r\n`,
    );
    for (let sent = 0; sent < request.length;) sent += await opened.write(request.subarray(sent));
    return verdict(await readStatusLine(opened));
  };
  const late = new Promise<TunnelProbe>((resolve) => {
    timer = setTimeout(() => resolve({ state: 'down', http: conn ? 'timeout' : '000' }), timeoutMs);
  });

  try {
    return await Promise.race([
      ask().catch((): TunnelProbe => ({ state: 'down', http: conn ? 'closed' : '000' })),
      late,
    ]);
  } finally {
    over = true;
    clearTimeout(timer);
    try { (conn as TunnelConn | null)?.close(); } catch { /* already closed */ }
  }
}
