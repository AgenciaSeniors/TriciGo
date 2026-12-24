// ============================================================
// supabase/functions/send-campaign/index.ts
//
// The only sender of admin campaigns (00649). Two callers:
//   - the panel, right after inserting a campaign with "Enviar ahora":
//       { campaign_id }   (an admin, or marketing for a campaign its own account created)
//   - the cron job send-due-campaigns (dispatch_due_campaigns), with the service key:
//       { due: true }     answers 202 at once and, in the background (EdgeRuntime.waitUntil),
//                         claims one due campaign, sends it, and claims the next, until none is
//                         due or DUE_TIME_BUDGET_MS is spent. pg_net's 30 s timeout never cuts the
//                         call, and a worker that is stopped mid-run leaves at most the campaign
//                         it was sending in 'sending'; the rest stay 'scheduled' for the next
//                         minute's call instead of being swept to failed/interrupted.
//
// A campaign is claimed (scheduled -> sending) by claim_campaigns, one statement with
// FOR UPDATE SKIP LOCKED, so the button and the cron never send it twice. The recipients come
// from campaign_recipient_ids (SQL, at send time). Push and e-mail go through the existing
// send-push and send-bulk-email with the service key, RECIPIENT_CHUNK ids per call; their own
// rules (notification preferences, marketing consent, proven addresses) still apply.
//
// A campaign with a code is checked again right before sending (TG-142, D10): it can wait for days,
// and the code can end, run out or be turned off meanwhile. If the code no longer applies, or could
// not be read, nothing is sent through any channel and the campaign ends 'failed' with the reason
// (promo_expired, promo_exhausted…) in last_error. The panel shows it in words.
// ============================================================
import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { isAdminRole, isPanelStaffRole } from '../_shared/panel-roles.ts';
import {
  campaignChannels,
  campaignEmailHtml,
  campaignOutcome,
  chunkIds,
  MAX_ERROR,
  mergeChannelResults,
  type ChannelResult,
} from '../_shared/campaign-send.ts';
import { CAMPAIGN_CODE_COLUMNS, campaignCodeStatus, type CampaignCode } from '../_shared/campaign-code.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// Canonical form only. Anything else would reach claim_campaigns and fail there with 22P02 (500).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * How long a due run keeps claiming campaigns, measured from the start of the request. The
 * worker's wall clock is 400 s; stopping new claims at 300 s leaves the campaign in progress
 * room to finish. A campaign that alone takes longer (a very large e-mail send) can still be cut;
 * that is the stuck-send sweep's case. Unclaimed campaigns stay 'scheduled' and the cron calls
 * again within a minute. Claims are exclusive (FOR UPDATE SKIP LOCKED), so two runs at once are
 * safe.
 */
const DUE_TIME_BUDGET_MS = 300_000;

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : '',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

interface Campaign {
  id: string;
  channel: string;
  message_title: string;
  message_body: string;
  promo_code_id: string | null;
  created_by: string | null;
}

// Supabase's background-task API; absent in tests and older runtimes.
declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

// Untyped client, as in create-netopia-payment-intent. ReturnType<typeof createClient> would pin the
// generics to their constraints and reject rpc arguments and update rows on untyped tables.
type Client = SupabaseClient;

async function callChannel(
  channel: 'push' | 'email',
  url: string,
  serviceKey: string,
  payload: Record<string, unknown>,
): Promise<ChannelResult> {
  const fn = channel === 'push' ? 'send-push' : 'send-bulk-email';
  try {
    const res = await fetch(`${url}/functions/v1/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify(payload),
    });
    const json = (await res.json().catch(() => ({}))) as { sent?: number; error?: string };
    if (!res.ok) return { channel, ok: false, sent: 0, error: json.error ?? `HTTP ${res.status}` };
    return { channel, ok: true, sent: Number(json.sent ?? 0) };
  } catch (err) {
    return { channel, ok: false, sent: 0, error: (err as Error).message };
  }
}

/**
 * One channel to every recipient, RECIPIENT_CHUNK ids per call (see campaign-send.ts), the
 * calls one after another, merged into one result for the channel. afterChunk gets the running
 * total sent through this channel after each call.
 */
async function sendChannelInChunks(
  channel: 'push' | 'email',
  url: string,
  serviceKey: string,
  ids: string[],
  payload: (chunk: string[]) => Record<string, unknown>,
  afterChunk: (sentSoFar: number) => Promise<void>,
): Promise<ChannelResult> {
  const parts: ChannelResult[] = [];
  let sentSoFar = 0;
  for (const chunk of chunkIds(ids)) {
    const part = await callChannel(channel, url, serviceKey, payload(chunk));
    parts.push(part);
    sentSoFar += part.sent;
    await afterChunk(sentSoFar);
  }
  return mergeChannelResults(channel, parts);
}

/**
 * Saves how far a send got, while the campaign is still 'sending'. If the worker dies halfway,
 * the stuck-send sweep marks the row failed/interrupted and these counters still show what went
 * out, so whoever recreates the campaign can see that part of it was already sent. Best effort:
 * a failed progress write is logged and the send goes on.
 */
async function recordProgress(client: Client, id: string, row: Record<string, unknown>): Promise<void> {
  try {
    const { error } = await client.from('campaigns').update(row).eq('id', id).eq('status', 'sending');
    if (error) console.warn(`[send-campaign] progress of ${id} not saved`, error.message);
  } catch (err) {
    console.warn(`[send-campaign] progress of ${id} not saved`, err);
  }
}

/**
 * Writes a campaign's result, only while it is still 'sending', so it never overwrites what the
 * stuck-send sweep recorded. true when the row was updated. An error (or a throw) is retried
 * once; 0 rows (the sweep already marked it failed/interrupted) is final. Never throws: a send
 * that happened must not turn into a 'failed' write because the result write failed.
 */
async function recordResult(client: Client, id: string, row: Record<string, unknown>): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { data, error } = await client
        .from('campaigns')
        .update(row)
        .eq('id', id)
        .eq('status', 'sending')
        .select('id');
      if (!error) {
        if (Array.isArray(data) && data.length > 0) return true;
        console.error(
          `[send-campaign] RESULT NOT RECORDED for ${id}: the campaign is no longer 'sending' ` +
            '(the stuck-send sweep already marked it failed/interrupted, or the row was deleted). What was sent:',
          JSON.stringify(row),
        );
        return false;
      }
      console.error(`[send-campaign] could not record the result of ${id} (attempt ${attempt}/2)`, error.message);
    } catch (err) {
      console.error(`[send-campaign] could not record the result of ${id} (attempt ${attempt}/2)`, err);
    }
  }
  console.error(
    `[send-campaign] RESULT NOT RECORDED for ${id}: the write failed twice; the row stays 'sending' until the ` +
      'stuck-send sweep marks it interrupted. What was sent:',
    JSON.stringify(row),
  );
  return false;
}

/** Why the campaign cannot go out with its code, as last_error keeps it; null when it can. */
async function campaignCodeProblem(client: Client, promoId: string): Promise<string | null> {
  const { data, error } = await client.from('promotions').select(CAMPAIGN_CODE_COLUMNS).eq('id', promoId).maybeSingle();
  if (error) {
    console.error('[send-campaign] could not read the code of a campaign', error.message);
    return 'promo_unreadable';
  }
  if (!data) return 'promo_missing';
  const status = campaignCodeStatus(data as unknown as CampaignCode, new Date());
  return status === 'active' ? null : `promo_${status}`;
}

async function sendCampaign(client: Client, url: string, serviceKey: string, c: Campaign) {
  const results: ChannelResult[] = [];
  let fatalError: string | undefined;
  let ids: string[] = [];

  const channels = campaignChannels(c.channel);
  if (!channels) {
    // Nothing to send it through: fail it without reading the segment.
    fatalError = `unknown channel: ${String(c.channel)}`;
  } else if (c.promo_code_id) {
    fatalError = (await campaignCodeProblem(client, c.promo_code_id)) ?? undefined;
  }
  if (channels && !fatalError) {
    const { data, error } = await client.rpc('campaign_recipient_ids', { p_campaign_id: c.id });
    if (error) {
      fatalError = `recipients: ${error.message}`;
    } else {
      ids = Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : [];
    }
  }

  if (channels && !fatalError && ids.length > 0) {
    const progress = { push_sent: 0, email_sent: 0 };
    const saveProgress = () =>
      recordProgress(client, c.id, {
        recipient_count: ids.length,
        push_sent: progress.push_sent,
        email_sent: progress.email_sent,
        sent_count: Math.max(progress.push_sent, progress.email_sent),
      });
    await saveProgress();
    if (channels.includes('push')) {
      results.push(await sendChannelInChunks('push', url, serviceKey, ids, (chunk) => ({
        user_ids: chunk,
        title: c.message_title,
        body: c.message_body,
        category: 'campaign',
        data: { deep_link: 'tricigo://home', content_type: 'campaign', content_id: c.id },
      }), (sent) => {
        progress.push_sent = sent;
        return saveProgress();
      }));
    }
    if (channels.includes('email')) {
      const bodyHtml = campaignEmailHtml(c.message_body);
      results.push(await sendChannelInChunks('email', url, serviceKey, ids, (chunk) => ({
        user_ids: chunk,
        subject: c.message_title,
        body_html: bodyHtml,
        promo_code_id: c.promo_code_id,
      }), (sent) => {
        progress.email_sent = sent;
        return saveProgress();
      }));
    }
  }

  const outcome = campaignOutcome(results, fatalError);
  const row = {
    status: outcome.status,
    recipient_count: ids.length,
    push_sent: outcome.pushSent,
    email_sent: outcome.emailSent,
    sent_count: outcome.sentCount,
    last_error: outcome.lastError,
    sent_at: new Date().toISOString(),
  };
  const recorded = await recordResult(client, c.id, row);
  console.info(
    `[send-campaign] ${c.id}: ${outcome.status} recipients=${ids.length} push=${outcome.pushSent} email=${outcome.emailSent}` +
      (outcome.lastError ? ` error=${outcome.lastError}` : ''),
  );
  return { id: c.id, ...row, recorded, channels: results };
}

/**
 * sendCampaign, but an unexpected throw marks that campaign 'failed' instead of leaving it in
 * 'sending' or stopping the rest of a due run. The write goes through recordResult, like
 * sendCampaign's, so it never overwrites what the stuck-send sweep already recorded.
 */
async function sendCampaignSafely(client: Client, url: string, serviceKey: string, c: Campaign) {
  try {
    return await sendCampaign(client, url, serviceKey, c);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const row = {
      status: 'failed' as const,
      recipient_count: 0,
      push_sent: 0,
      email_sent: 0,
      sent_count: 0,
      last_error: `unexpected: ${message}`.slice(0, MAX_ERROR),
      sent_at: new Date().toISOString(),
    };
    console.error('[send-campaign] unexpected error, marking the campaign failed', c.id, err);
    const recorded = await recordResult(client, c.id, {
      status: row.status,
      last_error: row.last_error,
      sent_at: row.sent_at,
    });
    return { id: c.id, ...row, recorded, channels: [] as ChannelResult[] };
  }
}

/**
 * The due run: claim one campaign, send it, repeat, until nothing is due or the time budget is
 * spent. Never throws: a claim that fails ends the run (the next cron call retries), and
 * sendCampaignSafely already turns a failed send into a 'failed' row.
 */
async function sendDueCampaigns(client: Client, url: string, serviceKey: string, requestStart: number) {
  let sent = 0;
  for (;;) {
    if (Date.now() - requestStart >= DUE_TIME_BUDGET_MS) {
      console.info(`[send-campaign] due run: time budget spent after ${sent} campaign(s); the rest wait for the next call`);
      return;
    }
    let claimed: Campaign[];
    try {
      const { data, error } = await client.rpc('claim_campaigns', { p_campaign_id: null, p_limit: 1 });
      if (error) {
        console.error('[send-campaign] due run: claim failed', error.message);
        return;
      }
      claimed = (data ?? []) as Campaign[];
    } catch (err) {
      console.error('[send-campaign] due run: claim failed', err);
      return;
    }
    if (claimed.length === 0) {
      if (sent > 0) console.info(`[send-campaign] due run: ${sent} campaign(s), nothing else due`);
      return;
    }
    await sendCampaignSafely(client, url, serviceKey, claimed[0]);
    sent += 1;
  }
}

Deno.serve(async (req) => {
  const requestStart = Date.now();
  const cors = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  try {
    const serviceKey = getServiceKey();
    const url = Deno.env.get('SUPABASE_URL')!;
    const client = createClient(url, serviceKey);
    const isInternal = isServiceKeyToken(req.headers.get('apikey') ?? '');

    let callerId: string | null = null;
    let callerRole: string | null = null;
    if (!isInternal) {
      const auth = req.headers.get('Authorization');
      if (!auth?.startsWith('Bearer ')) return json(401, { error: 'Missing authorization header' });
      const { data: { user }, error } = await client.auth.getUser(auth.replace('Bearer ', ''));
      if (error || !user) return json(401, { error: 'Invalid or expired token' });
      const { data: roleRow } = await client.from('users').select('role').eq('id', user.id).single();
      callerRole = (roleRow?.role as string | undefined) ?? null;
      if (!isPanelStaffRole(callerRole)) return json(403, { error: 'Forbidden: panel role required' });
      callerId = user.id;
    }

    const body = (await req.json().catch(() => ({}))) as { due?: unknown; campaign_id?: unknown };

    if (body.due === true) {
      if (!isInternal) return json(403, { error: 'Forbidden: due runs need the service key' });
      // Nothing is claimed before answering, so the answer only says the run was accepted; each
      // campaign's result is written to its row and logged.
      const work = sendDueCampaigns(client, url, serviceKey, requestStart);
      if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
      else await work;
      return json(202, { accepted: true });
    }

    const campaignId = typeof body.campaign_id === 'string' ? body.campaign_id : null;
    if (!campaignId) return json(400, { error: 'campaign_id required' });
    if (!UUID_RE.test(campaignId)) return json(400, { error: 'campaign_id must be a uuid' });

    if (!isInternal && !isAdminRole(callerRole)) {
      const { data: own } = await client.from('campaigns').select('created_by').eq('id', campaignId).single();
      if (!own || (own as { created_by: string | null }).created_by !== callerId) {
        return json(403, { error: 'Forbidden: not your campaign' });
      }
    }

    const { data, error } = await client.rpc('claim_campaigns', { p_campaign_id: campaignId, p_limit: 1 });
    if (error) throw new Error(error.message);
    const claimed = (data ?? []) as Campaign[];
    if (claimed.length === 0) {
      const { data: row } = await client.from('campaigns').select('status').eq('id', campaignId).single();
      return json(409, { error: 'not_claimable', status: (row as { status?: string } | null)?.status ?? null });
    }
    // Handed to waitUntil as well: past 150 s the gateway answers 504, and the send must still
    // finish and record its result.
    const work = sendCampaignSafely(client, url, serviceKey, claimed[0]);
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(work);
    return json(200, await work);
  } catch (err) {
    console.error('[send-campaign]', err);
    return json(500, { error: 'internal' });
  }
});
