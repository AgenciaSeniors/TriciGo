// Android notification channel for each push (TG-40).
//
// DUPLICATE of the ids in packages/utils/src/pushChannels.ts (Edge Functions cannot import
// @tricigo/utils). push-channels.test.ts fails if they differ.
//
// A ride offer goes on its own channel, which the driver app creates with the highest importance
// and its own vibration (apps/driver/src/hooks/useNotifications.ts), so a driver who mutes the
// other notices keeps hearing the offers. Everything else goes on 'rides'.
//
// Only to a driver whose app has that channel. Who shows a push that names a missing one depends
// on the app's state:
//   - app open: expo-notifications, on its own fallback channel, with high importance
//     (BaseNotificationBuilder.kt);
//   - app in the background or closed, or the phone locked: Firebase, before expo-notifications
//     sees it, on 'fcm_fallback_notification_channel', with DEFAULT importance
//     (CommonNotificationBuilder.java): it sounds, but nothing pops up over the screen.
// The second case is the one a push is for, so an offer stays on 'rides', which every version of the
// app creates, unless driversWithOffersChannel is sure.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';

export const RIDES_CHANNEL_ID = 'rides';
export const RIDE_OFFERS_CHANNEL_ID = 'ride_offers';

export function androidChannelFor(category: string | null | undefined, hasOffersChannel: boolean): string {
  return category === 'ride_offer' && hasOffersChannel ? RIDE_OFFERS_CHANNEL_ID : RIDES_CHANNEL_ID;
}

/** Driver apps create the channel from 2.0.0 on. A version that cannot be read does not count. */
export function versionHasOffersChannel(appVersion: string | null | undefined): boolean {
  const match = /^(\d+)\.\d+/.exec(appVersion ?? '');
  return match !== null && Number(match[1]) >= 2;
}

/** An install not opened for longer is not one the driver works with (a reinstall leaves its old row). */
export const INSTALL_IN_USE_DAYS = 30;

/** An offer lives 60 seconds: past this, it goes on 'rides'. */
export const OFFERS_CHANNEL_READ_TIMEOUT_MS = 800;

/**
 * Which of these users surely have RIDE_OFFERS_CHANNEL_ID on every Android phone they drive with.
 *
 * user_devices has no version and does not say which app a token belongs to, so this is decided per
 * driver, with what the apps report:
 *   - app_opens (00622): every Android install of the driver app opened in the last 30 days is 2.0.0
 *     or later. With two phones, one of them older, both stay on 'rides';
 *   - push_registration_status (00585): the driver app registered for pushes. Without that the offer
 *     only arrives through the rider app, which does not create the channel.
 *
 * Never rejects. A failed or slow read answers with nobody.
 */
export async function driversWithOffersChannel(
  db: SupabaseClient,
  userIds: string[],
  timeoutMs: number = OFFERS_CHANNEL_READ_TIMEOUT_MS,
): Promise<Set<string>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const since = new Date(Date.now() - INSTALL_IN_USE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const reads = Promise.all([
      db.from('app_opens').select('user_id, app_version').in('user_id', userIds)
        .eq('app', 'driver').eq('platform', 'android').gte('last_opened_at', since)
        .abortSignal(controller.signal),
      db.from('push_registration_status').select('user_id').in('user_id', userIds)
        .eq('app', 'driver').eq('outcome', 'registered')
        .abortSignal(controller.signal),
    ]);
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    const answer = await Promise.race([reads, late]);
    if (!answer) throw new Error(`no answer in ${timeoutMs} ms`);
    const [opens, registered] = answer;
    if (opens.error) throw opens.error;
    if (registered.error) throw registered.error;

    const installs = (opens.data ?? []) as { user_id: string; app_version: string | null }[];
    const updated = new Set(installs.map((i) => i.user_id));
    for (const i of installs) if (!versionHasOffersChannel(i.app_version)) updated.delete(i.user_id);
    return new Set(((registered.data ?? []) as { user_id: string }[]).map((r) => r.user_id).filter((id) => updated.has(id)));
  } catch (err) {
    console.warn('[push-channels] could not tell who has the offers channel, using rides:', (err as { message?: string })?.message);
    return new Set();
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
