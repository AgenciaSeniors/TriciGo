// ============================================================
// The pages that a signed link of an e-mail opens: /correos/baja (marketing e-mail) and
// /resumen-diario/baja (the team's daily digest).
//
// The link carries u (account id) and t (its signed token) in the URL fragment (#u=…&t=…), which
// browsers never send to the server, so they stay out of access logs. Nothing changes on load: mail
// scanners and link previews open links by themselves, so only a button calls the Edge Function that
// checks the token. The token is never logged nor sent anywhere but there, and the fragment leaves the
// address bar right after it is read, so errors reported later from the page, later history entries
// and links followed from it do not carry it.
// ============================================================

import { getSupabaseClient } from '@tricigo/api';

export interface SignedEmailLink {
  u: string;
  t: string;
}

export type EmailLinkErrorReason = 'bad_link' | 'not_found' | 'rate_limited' | 'network' | 'server';
export type EmailLinkAnswer =
  | { ok: true }
  | { ok: false; reason: EmailLinkErrorReason; /** Only when the server said how long. */ retryAfterMin: number | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[0-9a-f]{64}$/;

/**
 * Clears the fragment from the address bar and from the history entry. On load the App Router
 * copies the full URL, fragment included, into the internal tree it keeps in history.state, so the
 * entry is first rewritten with that tree cleaned (state with __NA goes straight to the browser),
 * then replaced with state null, which goes through the router: it adopts the clean URL and tree,
 * and a later re-render of the router does not write the fragment back.
 */
function forgetFragment(hash: string) {
  const url = window.location.pathname + window.location.search;
  try {
    const state: unknown = window.history.state;
    if (state && typeof state === 'object' && (state as { __NA?: unknown }).__NA) {
      window.history.replaceState(JSON.parse(JSON.stringify(state).split(hash).join('')), '', url);
    }
  } catch {
    // An entry that cannot be copied keeps its state; the address bar is still cleaned below.
  }
  window.history.replaceState(null, '', url);
}

/**
 * The account and the token of the address, or null when the link is incomplete. Clears the fragment
 * as well. Call it once, from an effect guarded against StrictMode's second run.
 */
export function takeSignedEmailLink(): SignedEmailLink | null {
  const { hash, pathname } = window.location;
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const u = params.get('u') ?? '';
  const t = params.get('t') ?? '';
  if (hash) {
    // Deferred one tick: the App Router installs its history patch in an effect of its own, which
    // runs after this one. No cleanup on purpose: StrictMode's simulated unmount would cancel it
    // and the guarded second run would never schedule it again.
    setTimeout(() => {
      if (window.location.pathname === pathname) forgetFragment(hash);
    }, 0);
  }
  return UUID_RE.test(u) && TOKEN_RE.test(t) ? { u, t } : null;
}

interface FailureBody {
  error?: string;
  retryAfterSec?: number;
}

/** supabase-js puts the raw Response of a non-2xx answer on `error.context`. */
async function readFailure(err: unknown): Promise<{ status: number | null; body: FailureBody | null }> {
  const ctx = (err as { context?: unknown } | null)?.context;
  if (!(ctx instanceof Response)) return { status: null, body: null };
  try {
    return { status: ctx.status, body: (await ctx.json()) as FailureBody };
  } catch {
    return { status: ctx.status, body: null };
  }
}

function failure(status: number | null, body: FailureBody | null): EmailLinkAnswer {
  const code = body?.error;
  const as = (reason: EmailLinkErrorReason, retryAfterMin: number | null = null): EmailLinkAnswer => ({ ok: false, reason, retryAfterMin });
  if (code === 'bad_request' || code === 'bad_link' || status === 400 || status === 403) return as('bad_link');
  if (code === 'not_found' || status === 404) return as('not_found');
  if (status === 429) {
    const sec = typeof body?.retryAfterSec === 'number' && body.retryAfterSec > 0 ? body.retryAfterSec : null;
    return as('rate_limited', sec === null ? null : Math.ceil(sec / 60));
  }
  return as('server');
}

/** Calls the Edge Function of the page with the link. Never throws. */
export async function callWithEmailLink(fn: string, link: SignedEmailLink, extra: Record<string, unknown> = {}): Promise<EmailLinkAnswer> {
  try {
    const { data, error } = await getSupabaseClient().functions.invoke<{ ok?: boolean }>(fn, { body: { ...link, ...extra } });
    if (!error) return data?.ok === true ? { ok: true } : failure(null, null);
    if (error.name === 'FunctionsFetchError') return { ok: false, reason: 'network', retryAfterMin: null };
    const { status, body } = await readFailure(error);
    return failure(status, body);
  } catch {
    return { ok: false, reason: 'network', retryAfterMin: null };
  }
}
