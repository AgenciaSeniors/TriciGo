// ============================================================
// TriciGo — fetch with a timeout, for Supabase clients
// Its own module (no side effects) so the admin panel can give it to the
// @supabase/ssr client it owns without loading the rest of @tricigo/api.
// ============================================================

// ── Global fetch timeout (PASS #3 resilience) ──
// On a stalled Cuban 3G connection a Supabase HTTP request can hang
// indefinitely at the TCP layer — the socket never errors unless the server
// closes it — so the UI shows a loading spinner forever and the user has to
// kill and reopen the app. We wrap the client's fetch with an AbortController
// timeout so a dead connection surfaces as an error (which TanStack Query then
// retries) instead of hanging. Reads/writes get a tight backstop; uploads and
// edge functions (which can legitimately be slow over a poor link) get a
// generous one so we never abort a real-but-slow transfer.
import { adjustAuthResponse } from './clockSafeAuth';
import { isGatewayStatus } from './errors';
import { noteServerDate } from './serverClock';
import { isRejectedUserToken } from './sessionRecovery';

const READ_TIMEOUT_MS = 30_000;
const LONG_TIMEOUT_MS = 120_000;

export interface TimeoutFetchOptions {
  /**
   * Called when PostgREST rejects the user's token (see sessionRecovery.ts).
   * Must not throw and must not wait: the response is returned either way.
   */
  onUserTokenRejected?: () => void;
  /**
   * Called when a request never got an answer: no network, or our timeout.
   * The app re-checks its connection on it (TG-91): NetInfo alone could take
   * a minute to notice a Wi-Fi without internet. Not called when the caller
   * aborted the request. Must not throw and must not wait.
   */
  onNetworkFailure?: () => void;
}

// Loosely typed (input/init: any) on purpose: the exact `fetch` signature
// differs across the consuming environments (React Native vs Next.js DOM lib),
// so a strict `typeof fetch` annotation fails type-check in one of them. `any`
// params keep this assignable to whatever Supabase's `global.fetch` expects.
export function makeTimeoutFetch(options: TimeoutFetchOptions = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (input: any, init?: any): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : (input?.href ?? input?.url ?? '');
    // Edge functions (incl. all authenticated uploads, which route through
    // /functions/v1/storage-upload + upload-delivery-photo) and direct storage
    // ops can be slow on 3G — give them the generous backstop.
    const isLongOp = /\/functions\/v1\/|\/storage\/v1\//.test(String(url));
    const timeoutMs = isLongOp ? LONG_TIMEOUT_MS : READ_TIMEOUT_MS;

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const clear = () => clearTimeout(timer);
    // Respect a caller-supplied AbortSignal (e.g. the address-search
    // components abort stale requests): abort ours when theirs fires.
    const callerSignal: AbortSignal | undefined = init?.signal ?? undefined;
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort();
      else callerSignal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    // A request that never got an answer, or whose answer stopped arriving: the
    // app re-checks its connection (TG-91). Not when the caller aborted it.
    const reportNetworkFailure = () => {
      if (options.onNetworkFailure && !callerSignal?.aborted) {
        try {
          options.onNetworkFailure();
        } catch { /* best-effort: the caller still gets the error */ }
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (globalThis.fetch as any)(input, { ...init, signal: controller.signal })
      .then((res: Response) => {
        // A phone clock that is wrong by an hour (Cuba, 2026-11-01) must not
        // break sessions or ride offers: see clockSafeAuth.ts and serverClock.ts.
        try {
          noteServerDate(res.headers?.get?.('date'));
        } catch { /* a response without headers: nothing to learn */ }
        if (options.onUserTokenRejected && isRejectedUserToken(String(url), init, res.status)) {
          try {
            options.onUserTokenRejected();
          } catch { /* recovery is best-effort; the caller still gets its response */ }
        }
        return adjustAuthResponse(String(url), res)
          .then((adjusted) => keepDeadlineOverBody(adjusted, clear, () => {
            if (timedOut) reportNetworkFailure();
          }))
          .then((kept) => nameGatewayAnswer(String(url), kept));
      }, (err: unknown) => {
        // Only the fetch itself failing: an answer the code above turns into an
        // error (a 429 on a token renewal) is not a lost connection.
        reportNetworkFailure();
        throw err;
      })
      .catch((err: unknown) => {
        clear();
        throw err;
      });
  };
}

/**
 * An answer that is the gateway's and not PostgREST's: nobody answered behind it, or a 5xx without the
 * code that PostgREST always sends. supabase-js hands over its text without the status, so the text says
 * what it is, and getErrorMessage (@tricigo/utils) shows our words instead (TG-390). Nothing else changes:
 * the offline queue and the steps of a trip read the status, the code and the gateway's own words.
 */
async function nameGatewayAnswer(url: string, res: Response): Promise<Response> {
  if (!(res.status >= 500) || !url.includes('/rest/v1/')) return res;
  let body = await res.text();
  let error: Record<string, unknown> = { message: body };
  try {
    error = Object(JSON.parse(body));
  } catch { /* a page, a line of text or nothing */ }
  if (isGatewayStatus(res.status) || typeof error.code !== 'string') {
    body = JSON.stringify({ ...error, message: `server_unavailable ${res.status}: ${error.message ?? body}` });
  }
  return new Response(body, { status: res.status, statusText: res.statusText });
}

const BODY_READERS = ['json', 'text', 'arrayBuffer', 'blob', 'formData'] as const;

/**
 * Keeps the deadline running until the body has been read (TG-115, cross-review
 * pr1488-tg115-v2 B2). Where fetch streams the body (the web, Node), its promise
 * resolves with the headers, and a server that then stops sending left the read
 * waiting forever: the code screen could not be left. React Native's fetch only
 * resolves once the whole body is in, so there the deadline already covered it.
 * Reading the body clears the deadline; a body nobody reads is aborted when the
 * deadline passes, which changes nothing for it.
 */
function keepDeadlineOverBody(res: Response, clear: () => void, onBodyLost: () => void): Response {
  for (const name of BODY_READERS) {
    const read: unknown = (res as unknown as Record<string, unknown>)[name];
    if (typeof read !== 'function') continue;
    try {
      Object.defineProperty(res, name, {
        configurable: true,
        writable: true,
        value: (...args: unknown[]) => {
          let reading: Promise<unknown>;
          try {
            reading = Promise.resolve((read as (...a: unknown[]) => unknown).apply(res, args));
          } catch (err) {
            clear();
            throw err;
          }
          return reading.then((value) => {
            clear();
            return value;
          }, (err: unknown) => {
            clear();
            onBodyLost();
            throw err;
          });
        },
      });
    } catch {
      // A response we cannot wrap: the deadline stops at the headers, as before.
      clear();
      return res;
    }
  }
  return res;
}
