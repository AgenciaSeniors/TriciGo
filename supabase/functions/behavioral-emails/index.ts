// ============================================================
// TriciGo — Behavioral Emails Edge Function
// Runs daily via pg_cron to send automated emails:
//   - Welcome email: users registered in the last 24 hours
//   - Win-back email: users whose last ride was 7+ days ago. It is marketing: it
//     leaves out whoever said no to it (marketing_opt_in = false, 00618), in the app
//     or with the unsubscribe link it carries (_shared/marketing-unsubscribe.ts).
//
// Uses the send-email function to render and deliver emails
// via Resend. Tracks sends in the email_sends table to avoid
// duplicate deliveries.
//
// Recipients are only the addresses mailable_user_emails (00635)
// calls proven: anyone can sign up and type a stranger's address
// into the profile, and this cron would mail it the next morning.
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { fetchMailableEmails } from '../_shared/mailable-emails.ts';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { WEB_ORIGIN } from '../_shared/email-templates/_layout.ts';
import { marketingSecret, unsubscribeLinks } from '../_shared/marketing-unsubscribe.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean);

function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
}

function getSupabase() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    getServiceKey(),
  );
}

// ── Send email via the send-email Edge Function ──
async function sendEmail(
  supabaseUrl: string,
  serviceRoleKey: string,
  recipient_email: string,
  subject: string,
  template: string,
  data: Record<string, unknown>,
  listUnsubscribe?: string,
): Promise<boolean> {
  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/send-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceRoleKey}`,
        'apikey': serviceRoleKey,
      },
      body: JSON.stringify({ template, data, recipient_email, subject, list_unsubscribe: listUnsubscribe }),
    });
    if (!res.ok) {
      const err = await res.text();
      console.error(`[behavioral-emails] send-email error for ${recipient_email}:`, err);
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[behavioral-emails] Failed to call send-email:`, err);
    return false;
  }
}

// ── Track that an email was sent; false when it could not be saved ──
async function trackSend(
  supabase: ReturnType<typeof getSupabase>,
  userId: string,
  template: string,
): Promise<boolean> {
  const { error } = await supabase
    .from('email_sends')
    .insert({ user_id: userId, template });
  if (error) {
    console.error(`[behavioral-emails] Failed to track send for ${userId}/${template}:`, error.message);
  }
  return !error;
}

// ── Job A: Welcome email for new users (registered in last 24h) ──
async function processWelcomeEmails(supabase: ReturnType<typeof getSupabase>): Promise<number> {
  const cutoff = new Date(Date.now() - 86400000).toISOString(); // 24 hours ago

  // Find new users who haven't received a welcome email yet
  const { data: newUsers, error: usersError } = await supabase
    .from('users')
    .select('id, email, full_name')
    .gte('created_at', cutoff);

  if (usersError) {
    console.error('[behavioral-emails] Error fetching new users:', usersError.message);
    return 0;
  }
  if (!newUsers?.length) return 0;

  // Get users who already received a welcome email
  const userIds = newUsers.map((u: { id: string }) => u.id);
  const { data: alreadySent } = await supabase
    .from('email_sends')
    .select('user_id')
    .in('user_id', userIds)
    .eq('template', 'welcome');

  const sentSet = new Set((alreadySent ?? []).map((r: { user_id: string }) => r.user_id));
  const driversOnly = await driverOnlyAccounts(supabase, userIds);
  const mailable = await fetchMailableEmails(supabase, userIds);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = getServiceKey();

  let count = 0;
  for (const user of newUsers) {
    if (sentSet.has(user.id)) continue;
    if (driversOnly.has(user.id)) continue;
    const email = mailable.get(user.id);
    if (!email) continue;

    const ok = await sendEmail(
      supabaseUrl,
      serviceRoleKey,
      email,
      '\u00a1Bienvenido a TriciGo!',
      'welcome',
      { full_name: user.full_name ?? '' },
    );

    if (ok) {
      await trackSend(supabase, user.id, 'welcome');
      count++;
    }
  }

  return count;
}

/** PostgREST cuts an answer at this many rows without an error (max_rows in supabase/config.toml). */
const MAX_ROWS = 1000;

/**
 * Accounts per read of the driver signals. app_opens keeps about 40 rows per account at most
 * (20 installs of each app), so 20 accounts stay under MAX_ROWS.
 */
const SIGNAL_BATCH = 20;

/**
 * Accounts that signed up to drive: a driver profile, or only the driver app opened
 * (app_opens, 00622). The welcome is the rider's ("Pedir mi primer viaje"), so they do not get
 * it, unless they also opened the rider app. Measured on 2026-12-04: 113 of the 313 welcomes of
 * the last 60 days went to accounts with a driver profile.
 *
 * When either table cannot be read, or app_opens answers a full page that may be cut, the job
 * welcomes as it did before: a missed welcome is not sent again, a misworded one is only misworded.
 */
async function driverOnlyAccounts(
  supabase: ReturnType<typeof getSupabase>,
  userIds: string[],
): Promise<Set<string>> {
  const riderApp = new Set<string>();
  const drivers = new Set<string>();
  for (let i = 0; i < userIds.length; i += SIGNAL_BATCH) {
    const batch = userIds.slice(i, i + SIGNAL_BATCH);
    const [profiles, opens] = await Promise.all([
      supabase.from('driver_profiles').select('user_id').in('user_id', batch),
      supabase.from('app_opens').select('user_id, app').in('user_id', batch),
    ]);
    const error = profiles.error ?? opens.error;
    if (error || (opens.data ?? []).length >= MAX_ROWS) {
      console.error(
        '[behavioral-emails] Could not read the driver signals, welcoming everyone:',
        error ? error.message : `app_opens answered ${MAX_ROWS} rows, maybe not all`,
      );
      return new Set();
    }
    for (const row of (profiles.data ?? []) as Array<{ user_id: string }>) drivers.add(row.user_id);
    for (const row of (opens.data ?? []) as Array<{ user_id: string; app: string }>) {
      if (row.app === 'client') riderApp.add(row.user_id);
      if (row.app === 'driver') drivers.add(row.user_id);
    }
  }
  for (const id of riderApp) drivers.delete(id);
  return drivers;
}

// ── Job B: Win-back email for inactive users (last ride 7+ days ago) ──
async function processWinBackEmails(supabase: ReturnType<typeof getSupabase>): Promise<number> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  // "Inactive" = a customer with a completed ride, but none in the last 7
  // days. Aggregated in-memory from the rides table — no dedicated RPC
  // needed at current volume.
  return await processWinBackInactive(supabase, sevenDaysAgo);
}

/**
 * The rows of a read. supabase-js hands back a failure instead of throwing it, and here an empty answer
 * is not the safe one: it would write to someone who rode yesterday, or who got this a week ago. A failed
 * run is, and check_cron_http_failures reports it.
 */
function rowsOf<T>(read: { data: T[] | null; error: { message: string } | null }, what: string): T[] {
  if (read.error) throw new Error(`win-back: could not read ${what}: ${read.error.message}`);
  return read.data ?? [];
}

/** The same, for a read where a missing row writes to someone it should not: a full answer may be cut. */
function allRowsOf<T>(read: { data: T[] | null; error: { message: string } | null }, what: string): T[] {
  const rows = rowsOf(read, what);
  if (rows.length >= MAX_ROWS) throw new Error(`win-back: ${what} came back cut at ${MAX_ROWS} rows`);
  return rows;
}

async function processWinBackInactive(
  supabase: ReturnType<typeof getSupabase>,
  sevenDaysAgo: string,
): Promise<number> {
  // Customers who completed a ride within the last 7 days — excluded below.
  const recentRiders = allRowsOf(await supabase
    .from('rides')
    .select('customer_id')
    .eq('status', 'completed')
    .gte('completed_at', sevenDaysAgo), 'the recent rides');

  const recentRiderIds = new Set(recentRiders.map((r: { customer_id: string }) => r.customer_id));

  // Customers with older completed rides (newest first).
  const allRiders = rowsOf(await supabase
    .from('rides')
    .select('customer_id, completed_at')
    .eq('status', 'completed')
    .lt('completed_at', sevenDaysAgo)
    .order('completed_at', { ascending: false }), 'the older rides');

  if (!allRiders.length) return 0;

  // Deduplicate: keep only the most recent ride per customer, skipping
  // anyone who also has a ride within the last 7 days.
  const latestByRider = new Map<string, { customer_id: string; completed_at: string }>();
  for (const ride of allRiders) {
    if (!latestByRider.has(ride.customer_id) && !recentRiderIds.has(ride.customer_id)) {
      latestByRider.set(ride.customer_id, ride);
    }
  }

  if (latestByRider.size === 0) return 0;

  // Resolve user records (name + email) for the inactive customers.
  const riderIds = Array.from(latestByRider.keys());
  const profiles = rowsOf(await supabase
    .from('users')
    .select('id, email, full_name, marketing_opt_in')
    .in('id', riderIds), 'the people');

  // null is "never asked", as before; false is a no.
  type Rider = { id: string; email: string; full_name: string; marketing_opt_in: boolean | null };
  const reachable = (profiles as Rider[]).filter((p) => p.marketing_opt_in !== false);
  if (!reachable.length) return 0;

  // Attach days info
  const usersWithDays = reachable.map((p) => {
    const ride = latestByRider.get(p.id);
    const daysSince = ride
      ? Math.floor((Date.now() - new Date(ride.completed_at).getTime()) / 86400000)
      : 7;
    return { ...p, days_since_last_ride: daysSince };
  });

  return await sendWinBackBatch(supabase, usersWithDays);
}

async function sendWinBackBatch(
  supabase: ReturnType<typeof getSupabase>,
  users: Array<{ id: string; email: string; full_name: string; days_since_last_ride?: number }>,
): Promise<number> {
  const userIds = users.map(u => u.id);

  // Filter out users who already received a win_back email in the last 30 days
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000).toISOString();
  const alreadySent = allRowsOf(await supabase
    .from('email_sends')
    .select('user_id')
    .in('user_id', userIds)
    .eq('template', 'win_back')
    .gte('sent_at', thirtyDaysAgo), 'the e-mails already sent');

  const sentSet = new Set(alreadySent.map((r: { user_id: string }) => r.user_id));
  const mailable = await fetchMailableEmails(supabase, userIds);

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const serviceRoleKey = getServiceKey();
  const secret = marketingSecret((name) => Deno.env.get(name), serviceRoleKey);

  let count = 0;
  for (const user of users) {
    if (sentSet.has(user.id)) continue;
    const email = mailable.get(user.id);
    if (!email) continue;

    const days = user.days_since_last_ride ?? 7;
    const unsubscribe = await unsubscribeLinks({ secret, webOrigin: WEB_ORIGIN, supabaseUrl, userId: user.id });

    const ok = await sendEmail(
      supabaseUrl,
      serviceRoleKey,
      email,
      '\u00a1Te extra\u00f1amos! Vuelve a viajar con TriciGo',
      'win_back',
      { full_name: user.full_name ?? '', days_since_last_ride: days, unsubscribe_url: unsubscribe.page },
      unsubscribe.oneClick,
    );

    if (ok) {
      // Without its row the same person gets it again tomorrow, so the run stops at the first one.
      if (!(await trackSend(supabase, user.id, 'win_back'))) throw new Error('win-back: a send could not be saved');
      count++;
    }
  }

  return count;
}

// ── Main handler ──
Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // BUG-036 + BUG-199: cron auth. The pg_cron job presents the service-role key
  // in the `apikey` header (Authorization carries only the anon JWT), so the old
  // `authHeader.includes(SERVICE_ROLE_KEY)` check ALWAYS failed and every daily
  // run 401'd before sending any welcome/win-back email. Authorize on the
  // `apikey` header like auto-admin/sync-weather; keep the x-cron-secret fallback.
  const cronSecret = Deno.env.get('CRON_SECRET');
  const requestSecret = req.headers.get('x-cron-secret');
  const isServiceRole = isServiceKeyToken(req.headers.get('apikey') ?? '');
  if (!isServiceRole && (!cronSecret || requestSecret !== cronSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabase = getSupabase();
    const results: Record<string, unknown> = {};

    // Job A: Welcome emails
    const welcomeCount = await processWelcomeEmails(supabase);
    results.welcome_sent = welcomeCount;
    console.log(`[behavioral-emails] Welcome emails sent: ${welcomeCount}`);

    // Job B: Win-back emails
    const winBackCount = await processWinBackEmails(supabase);
    results.win_back_sent = winBackCount;
    console.log(`[behavioral-emails] Win-back emails sent: ${winBackCount}`);

    return new Response(
      JSON.stringify({ success: true, results }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    console.error('[behavioral-emails] Fatal error:', err);
    return new Response(
      JSON.stringify({ error: (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
