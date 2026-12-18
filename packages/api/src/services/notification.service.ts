import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import type { AppNotification, NotificationLog, NotificationType, PanelPerson } from '@tricigo/types';
import { exactHead, exactTotal, readPage, type PanelPageOptions, type PanelPageResult } from '../pagination';
import { realtimeStatusLogger } from './_realtime-status';
import { realEmail, PUSH_DETAIL_MAX_LEN } from '@tricigo/utils';
import type { PushRegistrationOutcome } from '@tricigo/utils';

export type AdminPushGroup = 'all' | 'customers' | 'drivers';

/** Saved inbox rows deliberately omit data payloads and private device information. */
export type PanelInboxNotification = Pick<AppNotification, 'id' | 'user_id' | 'type' | 'title' | 'body' | 'read' | 'created_at'> & {
  recipient?: PanelPerson | null;
};

export interface PanelInboxStats {
  totalToday: number;
  totalUnread: number;
  byType: Record<string, number>;
}

const INBOX_COLUMNS = 'id,user_id,type,title,body,read,created_at';

function requiredCount(count: number | null): number {
  if (count == null || !Number.isSafeInteger(count) || count < 0) throw new Error('Inbox count unavailable');
  return count;
}

/** Who "Notificar ahora" writes to: a push token and a sign-in in the last 30 days (admin or marketing). */
async function activePushUserIds(): Promise<string[]> {
  const { data, error } = await getSupabaseClient().rpc('get_active_push_user_ids', { p_active_days: 30 });
  if (error) throw error;
  return (data ?? []) as string[];
}

/** Who a manual notice to a group writes to: every account of the group with a push token. */
async function adminPushUserIds(group: AdminPushGroup): Promise<string[]> {
  const supabase = getSupabaseClient();
  const ids = new Set<string>();
  const pageSize = 1000;
  let cursor: string | undefined;
  for (;;) {
    let query = supabase
      .from('user_devices')
      .select('id, user_id, users!inner(role)')
      .not('push_token', 'is', null);
    if (group === 'customers') {
      query = query.eq('users.role', 'customer');
    } else if (group === 'drivers') {
      query = query.eq('users.role', 'driver');
    }
    if (cursor !== undefined) query = query.gt('id', cursor);
    const { data, error } = await query.order('id').limit(pageSize);
    if (error) throw error;
    const page = data ?? [];
    for (const row of page) ids.add(row.user_id as string);
    if (page.length < pageSize) break;
    cursor = page[page.length - 1]!.id;
  }
  return [...ids];
}

/** A stopped send with results from earlier batches; repeating it can duplicate delivery. */
export class PushBatchError extends Error {
  constructor(
    readonly sent: number,
    readonly targeted: number,
    readonly cause: unknown,
  ) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Push send stopped after ${sent} confirmed deliveries to ${targeted} targets: ${reason}`);
    this.name = 'PushBatchError';
  }
}

/** Keep PostgREST's user_id IN filter below the URL limit, as send-campaign does. */
async function sendPushInBatches(
  userIds: string[],
  payload: { title: string; body: string; category: string; data?: Record<string, unknown> },
): Promise<{ sent: number; failed: number; logged: boolean }> {
  const supabase = getSupabaseClient();
  const batchSize = 300;
  let sent = 0;
  let failed = 0;
  let logged = false;
  for (let offset = 0; offset < userIds.length; offset += batchSize) {
    try {
      const { data, error } = await supabase.functions.invoke('send-push', {
        body: { ...payload, user_ids: userIds.slice(offset, offset + batchSize) },
      });
      if (error) throw error;
      const res = (data ?? {}) as { sent?: number; failed?: number; logged?: boolean };
      sent += res.sent ?? 0;
      failed += res.failed ?? 0;
      logged ||= res.logged === true;
    } catch (error) {
      // Never retry: even the failed request may have delivered before losing its response.
      if (offset === 0) throw error;
      throw new PushBatchError(sent, userIds.length, error);
    }
  }
  return { sent, failed, logged };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A process only sees tokens minted by this installation. Never fetch all of a
// user's devices for logout: that would unsubscribe their other phones too.
interface PushSession {
  generation: number;
  paused: boolean;
  tokens: Set<string>;
  pending: Map<Promise<void>, AbortController>;
  logoutController?: AbortController;
  logoutOperation?: Promise<void>;
}
const pushSessions = new Map<string, PushSession>();
function pushSession(userId: string): PushSession {
  let session = pushSessions.get(userId);
  if (!session) {
    session = { generation: 0, paused: false, tokens: new Set(), pending: new Map() };
    pushSessions.set(userId, session);
  }
  return session;
}

/** The unread total and how to tell which notifications it already has; see `getUnreadSnapshot`. */
export interface UnreadSnapshot {
  count: number;
  /** The newest unread notifications, up to the limit asked. */
  ids: string[];
  /** With more unread than `ids`: the `created_at` of the oldest of them; otherwise null. */
  countedBefore: string | null;
}

export const notificationService = {
  /** Server paging shared with the other panel lists; a saved row is one recipient's item. */
  async getInboxPage(options: PanelPageOptions<Record<string, never>>): Promise<PanelPageResult<PanelInboxNotification>> {
    const supabase = getSupabaseClient();
    const result = await readPage<PanelInboxNotification>(
      supabase.from('notifications').select(INBOX_COLUMNS), options, ['created_at'],
    );
    const ids = [...new Set(result.rows.map(row => row.user_id))];
    if (!ids.length) return result;
    // notifications.user_id references auth.users. A public users embed is not a valid FK join.
    // A missing or unreadable public profile keeps PersonCell's id fallback.
    try {
      const { data, error } = await supabase.from('users').select('id,full_name,phone,email').in('id', ids);
      if (!error) {
        const people = new Map((data ?? []).map((row: { id: string } & PanelPerson) => [row.id, row]));
        result.rows = result.rows.map(row => ({ ...row, recipient: people.get(row.user_id) ?? null }));
      }
    } catch {
      // Names are optional metadata, independent of the saved inbox rows.
    }
    return result;
  },

  getInboxCount(_filters: Record<string, never>, signal?: AbortSignal): Promise<number | null> {
    return exactTotal(() => getSupabaseClient().from('notifications').select('id', exactHead), signal);
  },

  /** Exact type distribution over the same day as the total; reject truncated or drifting pages. */
  async getInboxStats(bounds: { start: string; end: string }, signal?: AbortSignal): Promise<PanelInboxStats> {
    const supabase = getSupabaseClient();
    const inboxSignal = signal ?? new AbortController().signal;
    if (inboxSignal.aborted) throw new Error('Inbox read canceled');
    const [today, unread] = await Promise.all([
      supabase.from('notifications').select('id', exactHead).gte('created_at', bounds.start).lt('created_at', bounds.end).abortSignal(inboxSignal),
      supabase.from('notifications').select('id', exactHead).eq('read', false).abortSignal(inboxSignal),
    ]);
    if (today.error) throw today.error;
    if (unread.error) throw unread.error;
    const totalToday = requiredCount(today.count);
    const totalUnread = requiredCount(unread.count);
    const byType: Record<string, number> = {};
    const seen = new Set<string>();
    for (let offset = 0; offset < totalToday; offset += 1000) {
      if (inboxSignal.aborted) throw new Error('Inbox read canceled');
      const expected = Math.min(1000, totalToday - offset);
      const { data, error, count } = await supabase.from('notifications')
        .select('id,type,created_at', { count: 'exact' })
        .gte('created_at', bounds.start).lt('created_at', bounds.end)
        .order('created_at', { ascending: false }).order('id', { ascending: true })
        .range(offset, offset + expected - 1).abortSignal(inboxSignal);
      if (error) throw error;
      if (requiredCount(count) !== totalToday || !data || data.length !== expected) throw new Error('Incomplete inbox type distribution');
      for (const row of data as { id: string; type: string }[]) {
        if (seen.has(row.id)) throw new Error('Incomplete inbox type distribution');
        seen.add(row.id);
        byType[row.type] = (byType[row.type] ?? 0) + 1;
      }
    }
    return { totalToday, totalUnread, byType };
  },

  /** Capture before resolving Expo's token, then check again before writing. */
  pushRegistrationGeneration(userId: string): number | null {
    const session = pushSession(userId);
    return session.paused ? null : session.generation;
  },

  /** Only the notification setup effect for a newly signed-in user resumes it. */
  resumePushRegistration(userId: string): void {
    const session = pushSession(userId);
    session.paused = false;
  },

  async registerPushToken(
    userId: string,
    token: string,
    platform: string,
  ): Promise<void> {
    const session = pushSession(userId);
    if (session.paused) return;
    const generation = session.generation;
    // Serialize against an older session's write and compensating delete. A late
    // old write must not delete the token just registered after a fresh login.
    const previous = [...session.pending.keys()];
    const controller = new AbortController();
    session.tokens.add(token);
    const write = (async () => {
      await Promise.allSettled(previous);
      if (session.paused || session.generation !== generation) return;
      const { error } = await getSupabaseClient()
        .from('user_devices')
        .upsert(
          { user_id: userId, push_token: token, platform },
          { onConflict: 'user_id,push_token' },
        )
        .abortSignal(controller.signal);
      if (error) throw error;
      if (session.paused || session.generation !== generation) {
        await notificationService.removePushToken(userId, token);
      }
    })();
    session.pending.set(write, controller);
    try {
      await write;
    } finally {
      session.pending.delete(write);
    }
  },

  /**
   * Stop all registration paths synchronously, drain writes, and delete this
   * installation's tokens while the caller still has its session for RLS.
   * The entire operation has one 3-second budget, including Expo resolution.
   */
  async removeDevicePushTokenForLogout(
    userId: string,
    resolveToken: () => Promise<string | undefined>,
  ): Promise<void> {
    const session = pushSession(userId);
    if (session.logoutOperation) return session.logoutOperation;
    session.paused = true;
    const generation = ++session.generation;
    const controller = new AbortController();
    session.logoutController = controller;
    const pending = [...session.pending];
    const tokens = new Set(session.tokens);
    session.tokens.clear();
    let expired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = async () => {
      // A known token avoids a network round-trip to Expo on the logout path.
      if (tokens.size === 0) {
        const token = await resolveToken();
        if (token) tokens.add(token);
      }
      await Promise.allSettled(pending.map(([write]) => write));
      if (expired || session.generation !== generation || !session.paused) return;
      await Promise.allSettled([...tokens].map((token) => notificationService.removePushToken(userId, token)));
    };
    const operation = (async () => {
      try {
        await Promise.race([
          cleanup().catch(() => {}),
          new Promise<void>((resolve) => { timer = setTimeout(resolve, 3000); }),
        ]);
      } finally {
        expired = true;
        clearTimeout(timer);
        // Cancel the transport too: racing a timer alone leaves an old DELETE
        // alive to erase a fresh login, or an old upsert alive to restore the row.
        controller.abort();
        for (const [, operationController] of pending) operationController.abort();
      }
    })();
    session.logoutOperation = operation;
    try {
      await operation;
    } finally {
      if (session.logoutOperation === operation) session.logoutOperation = undefined;
    }
  },

  /**
   * Record WHY this device does or does not have a push token.
   *
   * `user_devices` only ever records success, so a user who refused the OS
   * permission, one who was never asked, and one whose token minting threw are
   * indistinguishable on the server — all three are simply a missing row.
   * Measured 2026-09-08: 74 % of the people who used TriciGo in the last month
   * had no row, and nothing recorded which of the three it was.
   *
   * NEVER THROWS, by construction. Callers invoke this from inside the try
   * block of `registerPushTokenForUser`; if it threw, a registration that
   * actually succeeded would be reported as 'error' and the telemetry would
   * corrupt the very number it exists to measure. It also swallows the
   * table-missing error so the apps keep working before the migration lands.
   */
  async recordPushRegistration(params: {
    userId: string;
    app: 'client' | 'driver';
    outcome: PushRegistrationOutcome;
    platform: string;
    detail?: string | null;
  }): Promise<void> {
    try {
      // The ONLY place detail is cut, and it must stay equal to the DB CHECK
      // (`push_registration_status_detail_len`, migration 00586). Sending more
      // than the constraint allows fails the upsert, which the catch below
      // swallows — losing the whole row instead of its tail.
      const detail = params.detail ? params.detail.slice(0, PUSH_DETAIL_MAX_LEN) : null;
      const supabase = getSupabaseClient();
      const { error } = await supabase
        .from('push_registration_status')
        .upsert(
          {
            user_id: params.userId,
            app: params.app,
            outcome: params.outcome,
            platform: params.platform,
            detail,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,app' },
        );
      if (error) {
        // Telemetry is never worth a user-visible failure. The table may not
        // exist yet (PGRST205 / 42P01) on an app build that ships ahead of the
        // migration; anything else is logged and dropped just the same.
        console.warn('[notificationService] push registration telemetry failed:', error.message);
      }
    } catch (err) {
      console.warn('[notificationService] push registration telemetry threw:', err);
    }
  },

  async removePushToken(userId: string, token: string): Promise<void> {
    const session = pushSession(userId);
    const controller = session.paused && session.logoutController
      ? session.logoutController
      : new AbortController();
    const deletion = (async () => {
      const { error } = await getSupabaseClient()
        .from('user_devices')
        .delete()
        .eq('user_id', userId)
        .eq('push_token', token)
        .abortSignal(controller.signal);
      if (error) throw error;
    })();
    // Includes settings/settle deletes that started before logout. A fresh
    // login's upsert waits for their completion or transport cancellation too.
    session.pending.set(deletion, controller);
    try {
      await deletion;
    } finally {
      session.pending.delete(deletion);
    }
  },

  async getDeviceTokens(userId: string): Promise<string[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('user_devices')
      .select('push_token')
      .eq('user_id', userId)
      .not('push_token', 'is', null);
    if (error) throw error;
    return (data ?? []).map((row: { push_token: string }) => row.push_token);
  },

  async sendPushNotification(
    tokens: string[],
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<{ successCount: number; errorCount: number }> {
    if (tokens.length === 0) {
      return { successCount: 0, errorCount: 0 };
    }

    // Send one message per request. A user can have push tokens from multiple
    // Expo projects (the client and driver are separate Expo apps), and Expo's
    // push API rejects a batch that mixes experience IDs with a 400
    // (PUSH_TOO_MANY_EXPERIENCE_IDS). One token per request guarantees a single
    // project per call, so a multi-app user (e.g. someone who is both a rider
    // and a driver) still gets notified instead of the whole batch failing.
    const results = await Promise.all(
      tokens.map(async (token) => {
        try {
          const response = await fetch('https://exp.host/--/api/v2/push/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to: token,
              title,
              body,
              sound: 'default' as const,
              ...(data ? { data } : {}),
            }),
          });

          if (!response.ok) {
            const errBody = await response.text().catch(() => '');
            console.error(
              `[notification] Expo push API returned status ${response.status}${errBody ? ` — ${errBody.slice(0, 200)}` : ''}`,
            );
            return false;
          }

          // A single-message POST returns `data` as one ticket object; an array
          // POST returns an array. Handle both defensively.
          const result = (await response.json()) as {
            data?:
              | { status?: 'ok' | 'error'; id?: string; message?: string }
              | Array<{ status?: 'ok' | 'error'; id?: string; message?: string }>;
          };
          const ticket = Array.isArray(result.data) ? result.data[0] : result.data;
          if (ticket?.status === 'ok') {
            return true;
          }
          console.warn(
            `[notification] Push ticket error: ${ticket?.message ?? 'unknown'}`,
          );
          return false;
        } catch (err) {
          console.error('[notification] Failed to send push notification:', err);
          return false;
        }
      }),
    );

    const successCount = results.filter(Boolean).length;
    return { successCount, errorCount: results.length - successCount };
  },

  async notifyUser(
    userId: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    const tokens = await this.getDeviceTokens(userId);
    if (tokens.length === 0) {
      return;
    }

    const { successCount, errorCount } = await this.sendPushNotification(
      tokens,
      title,
      body,
      data,
    );
    console.log(
      `[notification] notifyUser ${userId}: ${successCount} sent, ${errorCount} failed`,
    );
  },

  /**
   * Broadcast push notification to all users of a specific role, or all users.
   */
  async broadcastPush(
    title: string,
    body: string,
    targetType: 'all' | 'customers' | 'drivers',
    sentBy: string,
    data?: Record<string, string>,
  ): Promise<{ successCount: number; errorCount: number }> {
    const supabase = getSupabaseClient();

    // Build query based on target
    let query = supabase
      .from('user_devices')
      .select('push_token, users!inner(role)')
      .not('push_token', 'is', null);

    if (targetType === 'customers') {
      query = query.eq('users.role', 'customer');
    } else if (targetType === 'drivers') {
      query = query.eq('users.role', 'driver');
    }

    const { data: devices, error } = await query;
    if (error) throw error;

    const tokens = (devices ?? []).map((d: Record<string, unknown>) => d.push_token as string);

    const result = tokens.length > 0
      ? await this.sendPushNotification(tokens, title, body, data)
      : { successCount: 0, errorCount: 0 };

    // Log the notification
    await supabase.from('notification_log').insert({
      title,
      body,
      target_type: targetType,
      sent_by: sentBy,
      sent_count: result.successCount,
    });

    return result;
  },

  /**
   * Send push notification to a specific user and log it.
   * If a category is provided, checks the user's notification preferences first.
   */
  async sendToUser(
    userId: string,
    title: string,
    body: string,
    sentBy: string,
    data?: Record<string, string>,
    category?: 'ride_updates' | 'chat_messages' | 'promotions' | 'payment_updates' | 'driver_approval',
  ): Promise<{ successCount: number; errorCount: number }> {
    const supabase = getSupabaseClient();

    // Check notification preferences if a category is provided
    if (category) {
      try {
        const prefs = await this.getPreferences(userId);
        if (prefs && prefs[category] === false) {
          // User has disabled this notification category — skip sending
          return { successCount: 0, errorCount: 0 };
        }
      } catch {
        // If preferences check fails, send the notification anyway
      }
    }

    // Delivered by the send-push Edge Function (service-side, also saved to
    // the user's inbox). The admin panel used to call exp.host from the
    // browser, which blocks it: every driver-approval and document push it
    // ever logged went out to nobody. No category: send-push would overwrite
    // data.type with it, and the apps route on data.type.
    const { data: res, error } = await supabase.functions.invoke('send-push', {
      body: { user_ids: [userId], title, body, ...(data ? { data } : {}) },
    });
    if (error) throw error;
    const counts = (res ?? {}) as { sent?: number; failed?: number };
    const result = { successCount: counts.sent ?? 0, errorCount: counts.failed ?? 0 };

    // The admin history row needs a real user id (sent_by is a NOT NULL uuid);
    // callers that pass 'system' get no row instead of a failed insert.
    if (UUID_RE.test(sentBy)) {
      await supabase.from('notification_log').insert({
        title,
        body,
        target_type: 'user',
        target_user_id: userId,
        sent_by: sentBy,
        sent_count: result.successCount,
      });
    }

    return result;
  },

  /**
   * Send notification to multiple users (e.g., nearby drivers for a new ride).
   */
  async sendToMultipleUsers(
    userIds: string[],
    category: string,
    options: { title: string; body: string; data?: Record<string, string> },
  ): Promise<{ sent: number; failed: number }> {
    let sent = 0;
    let failed = 0;
    for (const userId of userIds) {
      try {
        await this.sendToUser(userId, options.title, options.body, 'system', options.data);
        sent++;
      } catch {
        failed++;
      }
    }
    return { sent, failed };
  },

  /**
   * Get notification history for admin panel.
   */
  async getNotificationHistory(
    page = 0,
    pageSize = 20,
  ): Promise<NotificationLog[]> {
    const supabase = getSupabaseClient();
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('notification_log')
      .select('*, recipient:users!notification_log_target_user_id_fkey(full_name, phone, email)')
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error) throw error;
    return (data ?? []) as NotificationLog[];
  },

  /**
   * Get a user's email address.
   */
  async getUserEmail(userId: string): Promise<string | null> {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from('users')
      .select('email')
      .eq('id', userId)
      .single();
    // Never return the synthetic phone-OTP placeholder (would bounce).
    return realEmail(data?.email);
  },

  /**
   * Send an email via the send-email Edge Function.
   */
  async sendEmail(params: {
    template: string;
    data: Record<string, unknown>;
    recipientEmail: string;
    subject: string;
    locale?: 'en' | 'es';
  }): Promise<{ success: boolean }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.functions.invoke('send-email', {
      body: {
        template: params.template,
        data: params.data,
        recipient_email: params.recipientEmail,
        subject: params.subject,
        locale: params.locale ?? 'es',
      },
    });
    if (error) throw error;
    return (data as { success: boolean }) ?? { success: false };
  },

  /**
   * Send an SMS via the send-sms Edge Function.
   * Only sends if user has sms_notifications_enabled = true.
   */
  async sendSMS(params: {
    userId: string;
    body: string;
    rideId?: string;
    eventType?: string;
  }): Promise<{ success: boolean }> {
    const supabase = getSupabaseClient();

    // Check user phone and SMS preference
    const { data: user } = await supabase
      .from('users')
      .select('phone, sms_notifications_enabled')
      .eq('id', params.userId)
      .single();

    if (!user?.phone || !user.sms_notifications_enabled) {
      return { success: false };
    }

    const { data, error } = await supabase.functions.invoke('send-sms', {
      body: {
        user_id: params.userId,
        phone: user.phone,
        body: params.body,
        ride_id: params.rideId,
        event_type: params.eventType,
      },
    });
    if (error) throw error;
    return (data as { success: boolean }) ?? { success: false };
  },

  /**
   * Update SMS notification preference for a user.
   */
  async updateSmsPreference(userId: string, enabled: boolean): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('users')
      .update({ sms_notifications_enabled: enabled })
      .eq('id', userId);
    if (error) throw error;
  },

  /**
   * Get SMS notification preference for a user.
   */
  async getSmsPreference(userId: string): Promise<boolean> {
    const supabase = getSupabaseClient();
    const { data } = await supabase
      .from('users')
      .select('sms_notifications_enabled')
      .eq('id', userId)
      .single();
    return data?.sms_notifications_enabled ?? false;
  },

  // ============================================================
  // Trusted Contact Notifications (Safety Sharing)
  //
  // Deliberately NO client-side SMS sender here: the send-sms EF is
  // service-role-only (a user JWT always gets 401), so trusted-contact
  // SMS goes through server paths exclusively:
  //   - ride accepted / completed → DB triggers (migs 00035/00473)
  //   - SOS → broadcast-emergency EF (trustedContactService) + the
  //     incident_reports safety-net trigger (mig 00165)
  // ============================================================

  // ============================================================
  // Push Notification Preferences
  // ============================================================

  async getPreferences(userId: string) {
    const supabase = getSupabaseClient();
    const { data } = await supabase.rpc('ensure_notification_preferences', { p_user_id: userId });
    return data as {
      id: string;
      user_id: string;
      ride_updates: boolean;
      chat_messages: boolean;
      promotions: boolean;
      payment_updates: boolean;
      driver_approval: boolean;
      created_at: string;
      updated_at: string;
    } | null;
  },

  async updatePreferences(userId: string, prefs: Partial<{
    ride_updates: boolean;
    chat_messages: boolean;
    promotions: boolean;
    payment_updates: boolean;
    driver_approval: boolean;
  }>) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('notification_preferences')
      .update({ ...prefs, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    return data;
  },

  /**
   * The "Email receipt" button (TG-3): asks the send-ride-receipt Edge Function to
   * mail this ride's receipt to the signed-in user's proven address. An optional
   * role selects the rider receipt or driver income statement; the server checks it. The function
   * checks that the caller is the rider or the driver of a completed ride.
   *
   * Resolves only when the receipt went out. Otherwise throws an AppError whose
   * code is the function's error code (`no_proven_email`, `rate_limited`,
   * `ride_not_found`, `ride_not_finished`, `send_failed`, `unauthorized`,
   * `internal`), or `network` when the function could not be reached.
   * Use rideReceiptErrorReason() to pick the message.
   */
  async sendRideReceipt(rideId: string, role?: 'driver' | 'rider'): Promise<void> {
    const supabase = getSupabaseClient();
    let result: Awaited<ReturnType<typeof supabase.functions.invoke>>;
    try {
      result = await supabase.functions.invoke('send-ride-receipt', {
        body: { ride_id: rideId, ...(role !== undefined ? { role } : {}) },
      });
    } catch {
      // supabase-js can reject with the fetch error itself when nothing answered.
      throw new AppError('Ride receipt: the function could not be reached', 'network', 0);
    }
    const { data, error } = result;
    if (error) {
      const ctx = (error as { context?: Response } | null)?.context;
      if (!ctx || typeof (ctx as Response).clone !== 'function') {
        // FunctionsFetchError / FunctionsRelayError: no answer from the function.
        throw new AppError('Ride receipt: the function could not be reached', 'network', 0);
      }
      let code = 'unknown';
      try {
        const body = (await ctx.clone().json()) as { error?: unknown } | null;
        if (typeof body?.error === 'string') code = body.error;
      } catch {
        // not JSON
      }
      throw new AppError(`Ride receipt not sent: ${code}`, code, ctx.status || 500);
    }
    if ((data as { sent?: unknown } | null)?.sent !== true) {
      throw new AppError('Ride receipt not sent', 'unknown', 500);
    }
  },

  // ============================================================
  // In-App Notification Inbox
  // ============================================================

  /**
   * Get paginated inbox notifications for a user.
   */
  async getInboxNotifications(
    userId: string,
    options: { unreadOnly?: boolean; limit?: number; offset?: number } = {},
  ): Promise<AppNotification[]> {
    const supabase = getSupabaseClient();
    const { unreadOnly = false, limit = 20, offset = 0 } = options;

    let query = supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId);

    if (unreadOnly) {
      query = query.eq('read', false);
    }

    query = query
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as AppNotification[];
  },

  /**
   * Get unread notification count for badge display.
   */
  async getUnreadCount(userId: string): Promise<number> {
    const supabase = getSupabaseClient();
    const { count, error } = await supabase
      .from('notifications')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('read', false);
    if (error) throw error;
    return count ?? 0;
  },

  /**
   * The unread total and, from the same request, the ids of the newest unread ones (up to
   * `limit`). The driver's bell uses them to tell a late delivery of a notification this total
   * already counted from a new one. When there are more unread than ids, `countedBefore` is the
   * `created_at` of the oldest id brought: every unread one created up to then is in the total too.
   */
  async getUnreadSnapshot(userId: string, limit = 50): Promise<UnreadSnapshot> {
    const supabase = getSupabaseClient();
    const { data, count, error } = await supabase
      .from('notifications')
      .select('id,created_at', { count: 'exact' })
      .eq('user_id', userId)
      .eq('read', false)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    const rows = (data ?? []) as { id: string; created_at: string }[];
    const total = count ?? 0;
    const oldest = rows[rows.length - 1];
    return {
      count: total,
      ids: rows.map((row) => row.id),
      countedBefore: total > rows.length && oldest ? oldest.created_at : null,
    };
  },

  /**
   * Mark a single notification as read.
   */
  async markAsRead(notificationId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('id', notificationId);
    if (error) throw error;
  },

  /**
   * Mark all notifications as read for a user.
   */
  async markAllAsRead(userId: string): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('user_id', userId)
      .eq('read', false);
    if (error) throw error;
  },

  /**
   * Create an inbox notification directly (without sending push).
   * Useful for programmatic notifications from services.
   */
  async createInboxNotification(
    userId: string,
    type: NotificationType,
    title: string,
    body: string,
    data?: Record<string, unknown>,
  ): Promise<AppNotification> {
    const supabase = getSupabaseClient();
    const { data: row, error } = await supabase
      .from('notifications')
      .insert({
        user_id: userId,
        type,
        title,
        body,
        data: data ?? null,
      })
      .select()
      .single();
    if (error) throw error;
    return row as AppNotification;
  },

  /**
   * Admin-only. Broadcast a push notification to every user with a
   * registered push_token who has signed in within the last 30 days.
   *
   * Used by the "Notificar ahora" button on admin announcement and
   * blog pages — when an admin publishes a new banner or blog post and
   * wants riders to know immediately, instead of waiting for them to
   * open the app and see it inline.
   *
   * Flow:
   *   1. Call `get_active_push_user_ids` RPC (admin-gated; returns []
   *      or throws if the caller is not an admin).
   *   2. If non-empty, invoke the existing `send-push` edge function
   *      with the resolved user_ids + title/body + a deep-link data
   *      payload that opens the app on the home tab.
   *
   * The deep_link defaults to `tricigo://home` so a tap reopens the app
   * where the banner/card lives. Pass a custom value to land elsewhere.
   *
   * Returns the count of users targeted (after DB-side dedup).
   */
  async broadcastToActiveUsers(opts: {
    title: string;
    body: string;
    contentType: 'announcement' | 'blog' | 'campaign' | 'promo';
    contentId?: string;
    deepLink?: string;
  }): Promise<{ targeted: number }> {
    // 1. Resolve eligible user_ids (admin-only RPC)
    const ids = await activePushUserIds();
    if (ids.length === 0) {
      return { targeted: 0 };
    }

    // 2. Deliver sequentially through send-push, which also persists the inbox.
    await sendPushInBatches(ids, {
      title: opts.title,
      body: opts.body,
      category: opts.contentType,
      data: {
        deep_link: opts.deepLink ?? 'tricigo://home',
        content_type: opts.contentType,
        ...(opts.contentId ? { content_id: opts.contentId } : {}),
      },
    });

    return { targeted: ids.length };
  },

  /** How many people broadcastToActiveUsers would write to now: the same list it sends to. */
  async countActiveUsers(): Promise<number> {
    return (await activePushUserIds()).length;
  },

  /** How many people sendAdminPush would write to now for a group: the same list it sends to. */
  async countAdminPush(group: AdminPushGroup): Promise<number> {
    return (await adminPushUserIds(group)).length;
  },

  /**
   * Admin-only. Send a campaign push to an EXPLICIT list of user_ids via
   * the `send-push` edge function (service-role).
   *
   * Unlike the legacy `sendToMultipleUsers` path (which fetches tokens in
   * the browser and POSTs to Expo directly — blocked by CORS and never
   * persisted to the inbox), this delivers server-side AND persists to the
   * in-app `notifications` inbox, exactly like `broadcastToActiveUsers`,
   * but targeted to a precomputed segment instead of all active users.
   *
   * Returns the EF's real `{ sent, failed }` plus the count targeted, so
   * the caller can surface accurate delivery numbers instead of guessing.
   */
  async sendCampaignPush(
    userIds: string[],
    opts: { title: string; body: string; deepLink?: string; contentId?: string },
  ): Promise<{ sent: number; failed: number; targeted: number }> {
    if (userIds.length === 0) return { sent: 0, failed: 0, targeted: 0 };

    const { sent, failed } = await sendPushInBatches(userIds, {
      title: opts.title,
      body: opts.body,
      category: 'campaign',
      data: {
        deep_link: opts.deepLink ?? 'tricigo://home',
        content_type: 'campaign',
        ...(opts.contentId ? { content_id: opts.contentId } : {}),
      },
    });
    return { sent, failed, targeted: userIds.length };
  },

  /**
   * Admin-only. Send a manual push from the admin /notifications page via
   * the `send-push` edge function (service-side delivery + inbox persistence)
   * and log it to notification_log (the page's history table).
   *
   * Replaces the legacy `broadcastPush`/`sendToUser` path for the admin
   * panel: those fetch exp.host directly, which works from React Native but
   * is CORS-blocked in a browser (same bug class as campaigns, fix #641) and
   * never persists to the `notifications` inbox.
   *
   * The sender is the signed-in admin, taken from the session
   * (notification_log.sent_by is a uuid; the panel used to pass 'admin').
   */
  async sendAdminPush(
    target: AdminPushGroup | { userId: string },
    opts: { title: string; body: string },
  ): Promise<{ successCount: number; errorCount: number }> {
    const supabase = getSupabaseClient();
    const { data: { user: admin } } = await supabase.auth.getUser();
    if (!admin) throw new Error('Admin not authenticated');

    let userIds: string[];
    let targetType: string;
    let targetUserId: string | null = null;

    if (typeof target === 'object') {
      userIds = [target.userId];
      targetType = 'user';
      targetUserId = target.userId;
    } else {
      targetType = target;
      userIds = await adminPushUserIds(target);
    }

    const logSend = async (sent: number) => {
      try {
        const { error } = await supabase.from('notification_log').insert({
          title: opts.title,
          body: opts.body,
          target_type: targetType,
          target_user_id: targetUserId,
          sent_by: admin.id,
          sent_count: sent,
        });
        if (error) throw error;
      } catch (logError) {
        // Delivery already happened; keep the send result even if history fails.
        console.warn('[notification] sendAdminPush: failed to write notification_log:',
          logError instanceof Error ? logError.message : (logError as { message?: string })?.message);
      }
    };

    try {
      const { sent, failed, logged } = await sendPushInBatches(userIds, {
        title: opts.title,
        body: opts.body,
        category: 'announcement',
      });
      // 00673: for an operator send-push writes the history row itself.
      if (!logged) await logSend(sent);
      return { successCount: sent, errorCount: failed };
    } catch (err) {
      if (err instanceof PushBatchError) await logSend(err.sent);
      throw err;
    }
  },

  /**
   * Subscribe to real-time inbox notifications for a user.
   * Follows the same pattern as chatService.subscribeToMessages().
   */
  subscribeToNotifications(
    userId: string,
    onNotification: (notification: AppNotification) => void,
  ) {
    const supabase = getSupabaseClient();
    return supabase
      .channel(`inbox:${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          onNotification(payload.new as AppNotification);
        },
      )
      .subscribe(realtimeStatusLogger('inbox'));
  },
};

/** Which message a failed receipt request deserves. */
export type RideReceiptErrorReason = 'no_proven_email' | 'rate_limited' | 'failed';

/** Maps an error thrown by notificationService.sendRideReceipt to the message to show. */
export function rideReceiptErrorReason(err: unknown): RideReceiptErrorReason {
  const code = err instanceof AppError ? err.code : null;
  if (code === 'no_proven_email') return 'no_proven_email';
  if (code === 'rate_limited') return 'rate_limited';
  return 'failed';
}
