// ============================================================
// supabase/functions/marketing-unsubscribe/index.ts
//
// Turns marketing e-mail off for one account: users.marketing_opt_in = false, with source
// 'email_link' (00823). send-bulk-email and the win_back of behavioral-emails leave that account out.
// Three callers, all with the signed link of _shared/marketing-unsubscribe.ts:
//   - tricigo.com/correos/baja POSTs { u, t } when the person taps the button. JSON with CORS.
//   - Gmail, Yahoo or Apple Mail POST to the address of List-Unsubscribe, with u and t in the query
//     string (RFC 8058), when the person taps their own "Unsubscribe".
//   - A mail app without that support opens the same address with GET. Nothing changes: it goes on to
//     the page, which asks. Scanners follow links with GET too.
//
// There is no way back from here: whoever holds an old e-mail must not be able to subscribe its
// reader again. The page says where to turn it on in the app.
//
// verify_jwt is off, since nobody is signed in. The token is checked first and only wrong ones count
// against the address that sends them (30 an hour): mail providers unsubscribe many people from a few
// addresses. The token is never logged here.
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey } from '../_shared/service-key.ts';
import { rateLimit, rateLimitResponse } from '../_shared/rate-limiter.ts';
import { WEB_ORIGIN } from '../_shared/email-templates/_layout.ts';
import { isMarketingToken, marketingSecret, TOKEN_RE, UUID_RE, unsubscribePageUrl } from '../_shared/marketing-unsubscribe.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const BAD_TOKENS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

/** The account and the token: in the query string from a mail provider, in the body from the page. */
async function readLink(req: Request): Promise<{ u: string; t: string }> {
  const query = new URL(req.url).searchParams;
  if (query.has('u') || query.has('t')) return { u: query.get('u') ?? '', t: query.get('t') ?? '' };
  if (req.method !== 'POST') return { u: '', t: '' };
  const raw: unknown = await req.json().catch(() => null);
  const body = (raw && typeof raw === 'object' ? raw : {}) as { u?: unknown; t?: unknown };
  return { u: typeof body.u === 'string' ? body.u : '', t: typeof body.t === 'string' ? body.t : '' };
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  try {
    const { u, t } = await readLink(req);
    const wellFormed = UUID_RE.test(u) && TOKEN_RE.test(t);

    if (req.method === 'GET' || req.method === 'HEAD') {
      const page = wellFormed ? unsubscribePageUrl(WEB_ORIGIN, u, t) : unsubscribePageUrl(WEB_ORIGIN);
      return new Response(null, { status: 303, headers: { Location: page, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

    const serviceKey = getServiceKey();
    const secret = marketingSecret((name) => Deno.env.get(name), serviceKey);
    if (!wellFormed || !(await isMarketingToken(secret, u, t))) {
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
      const rl = await rateLimit(`marketing-unsub-bad:${ip}`, BAD_TOKENS_PER_HOUR, HOUR_MS);
      return rl.allowed ? json(403, { error: 'bad_link' }) : rateLimitResponse(rl.retryAfterMs, cors);
    }

    // Only a choice that is not already "no": a second tap keeps the time and the source of the first.
    const client = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey);
    const turnOff = (change: Record<string, unknown>) =>
      client.from('users').update(change).eq('id', u).or('marketing_opt_in.is.null,marketing_opt_in.is.true');
    let { error } = await turnOff({ marketing_opt_in: false, marketing_opt_in_source: 'email_link' });
    if (error?.code === '23514') {
      // 00823 is not applied: the choice matters more than where it was made.
      ({ error } = await turnOff({ marketing_opt_in: false }));
    }
    if (error) {
      console.error('[marketing-unsubscribe] update failed:', error.code, error.message);
      return json(500, { error: 'internal' });
    }
    // An account that no longer exists gets no e-mail either: the answer is the same.
    return json(200, { ok: true });
  } catch (err) {
    console.error('[marketing-unsubscribe]', err instanceof Error ? err.message : String(err));
    return json(500, { error: 'internal' });
  }
});
