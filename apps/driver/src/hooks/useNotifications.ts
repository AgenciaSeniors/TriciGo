import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import i18next from 'i18next';
import { notificationService } from '@tricigo/api';
import {
  classifyPushPermission,
  describePushError,
  isRetryablePushTokenError,
  shouldFallbackToProxy,
  pushTokenRetryDelayMs,
  PUSH_TOKEN_MAX_ATTEMPTS,
  isSilentPush,
  RIDES_CHANNEL_ID,
  RIDE_OFFERS_CHANNEL_ID,
} from '@tricigo/utils';
import type { PushRegistrationOutcome } from '@tricigo/utils';
import { Platform, AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { clearAppBadge } from '@/lib/appBadge';
import { emitRideAssignedPush, isRideAssignedPush } from '@/utils/rideAssignedPush';
import { claimNotificationResponse } from '@/utils/notificationResponses';
import { fleetUpdateRoute } from '@/utils/fleetPush';
import { openSupportPanelLink } from '@/utils/supportPanel';
import { supportTicketRoute } from '@tricigo/utils/supportTicketPush';
import { driverDisputeRoute } from '@tricigo/utils/disputePush';

const NOTIF_PREF_KEY = '@tricigo/notifications_enabled';

// Preference keys for granular filtering. Multiple notification
// `data.type` values can map to the same toggle when they belong to
// the same UX category. Note: `ride_offer` is intentionally NOT
// mapped here — offers are core to being a working driver, so the
// only way to silence them is the master toggle (which is
// effectively going offline). See PR follow-up doc.
// MUST stay a superset of `FILTERABLE_CATEGORY_TO_PREF` in
// `supabase/functions/send-push/index.ts`. That map decides what the server
// refuses to send; this one is the last line of defence for anything already
// on the device — which is precisely what matters while the two sides briefly
// disagree (offline toggle, a push in flight when the preference changed).
// A category the server can filter but this map omits is silently presented.
const PREF_KEYS: Record<string, string> = {
  // Ride lifecycle
  ride: '@tricigo/notif_rides',
  ride_matching: '@tricigo/notif_rides',
  proximity: '@tricigo/notif_rides',
  scheduled_ride: '@tricigo/notif_rides',
  ride_updates: '@tricigo/notif_rides', // legacy category, still emitted
  // Chat
  chat: '@tricigo/notif_chat',
  // Wallet / payments (driver earnings)
  wallet: '@tricigo/notif_wallet',
  payment: '@tricigo/notif_wallet',
  wallet_recharge: '@tricigo/notif_wallet',
  wallet_recharge_refund: '@tricigo/notif_wallet',
  wallet_credit: '@tricigo/notif_wallet',
  wallet_debit: '@tricigo/notif_wallet',
  // Marketing / content (admin novedades, blog, promos)
  promo: '@tricigo/notif_promos',
  announcement: '@tricigo/notif_promos',
  blog: '@tricigo/notif_promos',
  news: '@tricigo/notif_promos',
  campaign: '@tricigo/notif_promos',
};

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    // Data-only messages (ride_offer_launch, the driver_keepalive nudge) wake
    // the background task (src/tasks/rideOfferLaunchTask.ts). They carry no
    // title/body; in foreground they still reach this handler, and presenting
    // one would drop an EMPTY notification in the tray. Never show them — the
    // visible offer push is a separate message.
    if (isSilentPush(notification.request.content)) {
      return { shouldShowAlert: false, shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false };
    }

    // Check master toggle first
    const masterPref = await AsyncStorage.getItem(NOTIF_PREF_KEY);
    if (masterPref === 'false') {
      return { shouldShowAlert: false, shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false };
    }

    // Check granular preference for this notification category
    const category = notification.request.content.data?.type as string | undefined;
    if (category && PREF_KEYS[category]) {
      const pref = await AsyncStorage.getItem(PREF_KEYS[category]);
      if (pref === 'false') {
        return { shouldShowAlert: false, shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false };
      }
    }

    return {
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    };
  },
});

/** Navigate to the appropriate screen based on notification data */
function handleNotificationNavigation(data: Record<string, unknown> | undefined) {
  // A support alert sent to an operator: open the ride in the panel, not this app's home.
  if (openSupportPanelLink(data)) return;
  if (!data?.type) return;

  const fleetRoute = fleetUpdateRoute(data);
  if (fleetRoute) {
    router.push(fleetRoute);
    return;
  }
  // Support answered the person's ticket or changed its status (00732): open the ticket.
  const ticketRoute = supportTicketRoute(data);
  if (ticketRoute) {
    router.push(ticketRoute);
    return;
  }
  // Somebody opened a dispute over the person's ride (00856): open the screen to answer.
  const disputeRoute = driverDisputeRoute(data);
  if (disputeRoute) {
    router.push(disputeRoute);
    return;
  }

  switch (data.type) {
    case 'ride':
      // Home tab shows active trip automatically
      router.push('/(tabs)');
      break;
    case 'ride_offer':
      // Home tab subscribes to ride_offers via Realtime and renders
      // the incoming offer modal. If the offer expired between push
      // delivery and tap, the home tab shows the "no longer available"
      // state — both paths are already handled in (tabs)/index.tsx.
      router.push('/(tabs)');
      break;
    case 'chat':
      if (data.ride_id) {
        router.push(`/chat/${data.ride_id}`);
      }
      break;
    case 'payment':
      // Ride-earning context → Earnings tab.
      router.push('/(tabs)/earnings');
      break;
    case 'wallet':
    case 'wallet_recharge':
    case 'wallet_recharge_refund':
    case 'wallet_credit':
    case 'wallet_debit':
      // Balance events (gifts/recharges, e.g. 00393) open the Wallet tab
      // where the new balance + transaction actually show. Without these
      // cases a tapped wallet push was a dead no-op.
      router.push('/(tabs)/wallet');
      break;
    case 'announcement':
    case 'blog':
    case 'news':
    case 'promo':
    case 'system':
      // Admin content (novedades/blog/promos) lives on the home tab.
      router.push('/(tabs)');
      break;
    default:
      // Any other category (lost_item, dispute_update, scheduled_ride,
      // delivery, campaign, sos, …): open home instead of a dead no-op,
      // matching the in-app inbox fallback (notifications/index.tsx).
      router.push('/(tabs)');
      break;
  }
}

/**
 * Vibration of the ride offers channel: three long pulses, against the short
 * double buzz of 'rides', so a driver can tell an offer from any other notice
 * with the phone in a pocket.
 */
const RIDE_OFFER_VIBRATION = [0, 600, 300, 600, 300, 600];

/**
 * Android: ensure the high-importance channels exist so killed-app pushes
 * make sound + heads-up. send-push names one on every push
 * (supabase/functions/_shared/push-channels.ts): 'ride_offers' for an offer,
 * 'rides' for everything else. Creating a channel needs no permission and is
 * idempotent, so it runs before the pref/permission gates — a device whose
 * channel is missing stays silent even after the user re-enables everything.
 *
 * TG-40: offers get their own channel so a driver who mutes the other notices
 * keeps hearing the offers. Android freezes a channel's sound, vibration and
 * importance the first time it is created: calling this again only updates the
 * name and the description. That is why 'rides' could be renamed from "Viajes y ofertas", and why a
 * custom offer sound will need a new channel id.
 *
 * The names show in the phone's settings, in the app's language: changing the
 * language runs this again (see useNotificationSetup).
 *
 * The client app creates 'rides' too (apps/client/src/lib/appNotifications.ts).
 */
async function ensureAndroidChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(RIDES_CHANNEL_ID, {
    name: i18next.t('driver:notifications.channel_rides', { defaultValue: 'Viajes y avisos' }),
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
  });
  try {
    await Notifications.setNotificationChannelAsync(RIDE_OFFERS_CHANNEL_ID, {
      name: i18next.t('driver:notifications.channel_offers', { defaultValue: 'Ofertas de viaje' }),
      description: i18next.t('driver:notifications.channel_offers_desc', {
        defaultValue: 'Suena cuando te llega un viaje para aceptar.',
      }),
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: RIDE_OFFER_VIBRATION,
    });
  } catch {
    // Never block the token registration that runs after this: without the
    // channel an offer still arrives, but on a fallback channel, and with the
    // app in the background or closed it does not pop up. The next start tries
    // again.
  }
}

/**
 * Our own stand-in for Expo's token endpoint, for phones whose ISP gets a 403
 * from Google Cloud's edge in front of exp.host.
 *
 * MUST end in a slash: getExpoPushTokenAsync builds the final URL by bare
 * string concatenation — `${baseUrl}push/getExpoPushToken` — with no
 * normalization (getExpoPushTokenAsync.js:62-63).
 *
 * Static dot notation is load-bearing: Metro only substitutes literal
 * `process.env.X` references, so computed access would ship as undefined.
 */
const EXPO_TOKEN_PROXY_URL = process.env.EXPO_PUBLIC_EXPO_TOKEN_PROXY_URL;

/**
 * Mint the Expo token through our proxy instead of straight from the device.
 *
 * Passing `baseUrl` has one documented side effect: expo-notifications skips
 * `setAutoServerRegistrationEnabledAsync(true)`, which is the loop that tells
 * Expo when FCM/APNs rotates the device token. That is an acceptable trade
 * ONLY because this runs after the direct path already failed — the people who
 * land here have no token at all today, so there is nothing to keep fresh.
 * Anyone for whom the direct path works never reaches this and keeps the
 * refresh loop intact.
 */
async function mintTokenViaProxy() {
  if (!EXPO_TOKEN_PROXY_URL) return undefined;
  return Notifications.getExpoPushTokenAsync({
    projectId: Constants.expoConfig?.extra?.eas?.projectId,
    baseUrl: EXPO_TOKEN_PROXY_URL,
  });
}


/**
 * The Expo push token for this device: straight from Expo, or through our proxy
 * if Expo will not answer this phone.
 *
 * Exported because two other places need the token VALUE, not a registration:
 * the settings switch's OFF branch (which deletes the row by token) and, in the
 * client, the startup path in services/push.service.ts. Before this existed,
 * each built its own options object inline and none of them had a fallback — so
 * on a blocked device the OFF branch silently failed to delete the row and the
 * person kept receiving pushes after turning notifications off.
 *
 * Returns undefined rather than throwing: every caller here is best-effort.
 */
export async function resolveExpoPushToken(): Promise<string | undefined> {
  try {
    const direct = await Notifications.getExpoPushTokenAsync({
      projectId: Constants.expoConfig?.extra?.eas?.projectId,
    });
    return direct.data;
  } catch (err) {
    if (!shouldFallbackToProxy(err)) return undefined;
    try {
      return (await mintTokenViaProxy())?.data;
    } catch {
      return undefined;
    }
  }
}

/**
 * The user this phone's token is registered for, as far as this process knows,
 * or null when it may be missing.
 *
 * Module state, not a ref of useNotificationSetup, because the settings switch
 * deletes the token too and the foreground retry has to know. As a ref it stayed
 * "registered" after the switch deleted the token: switching it on while the
 * phone blocked notifications and then allowing them in system Settings left the
 * switch on and the phone with no token (PR #1466).
 *
 * Set when a registration lands. Cleared by anything after which the row may be
 * gone: the switch turned off, a refusal, a failure, the phone blocking
 * notifications, a new device token (see useNotificationSetup).
 */
let registeredFor: string | null = null;

/** This phone's token may be gone: the next foreground registers it again. */
export function forgetPushRegistration(): void {
  registeredFor = null;
}

/** The person turned the notifications switch off in this app's settings. */
export async function notificationsSwitchedOff(): Promise<boolean> {
  return (await AsyncStorage.getItem(NOTIF_PREF_KEY).catch(() => null)) === 'false';
}

/**
 * The person asked for notifications outside the settings switch ("Activar" in
 * NotificationPermissionSheet): the switch follows. Otherwise the token they
 * get now, or once they allow them in system Settings, would be taken back out.
 */
export async function switchNotificationsOn(): Promise<void> {
  await AsyncStorage.setItem(NOTIF_PREF_KEY, 'true').catch(() => {});
}

/**
 * After a registration lands: if the switch was turned off meanwhile, its delete
 * may have run before this write, so take the token back out. Never throws.
 */
async function settleRegistration(userId: string, token: string, generation: number): Promise<void> {
  const switchedOff = await notificationsSwitchedOff();
  if (notificationService.pushRegistrationGeneration(userId) !== generation) return;
  if (!switchedOff) {
    registeredFor = userId;
    return;
  }
  registeredFor = null;
  try {
    await notificationService.removePushToken(userId, token);
  } catch {
    // The row stays, as when the switch's own delete fails.
  }
}

/**
 * Delete this phone's token for `userId`: the settings switch was turned off.
 *
 * Throws if the token cannot be deleted. If the switch is back on by the time the
 * delete lands, its registration may have landed first: this puts the token back.
 */
export async function unregisterPushTokenForUser(userId: string): Promise<void> {
  const generation = notificationService.pushRegistrationGeneration(userId);
  if (generation === null) return;
  registeredFor = null;
  // Through the proxy when Expo will not answer this phone: otherwise the
  // token cannot be resolved, the row is never deleted, and the person
  // keeps receiving pushes after switching them off.
  const token = await resolveExpoPushToken();
  if (!token || notificationService.pushRegistrationGeneration(userId) !== generation) return;
  await notificationService.removePushToken(userId, token);
  if (!(await notificationsSwitchedOff()) && notificationService.pushRegistrationGeneration(userId) === generation) {
    await registerPushTokenForUser(userId);
  }
}

/** Logout never changes the switch and never re-registers after deleting. */
export async function removePushTokenBeforeLogout(userId: string | null | undefined): Promise<void> {
  registeredFor = null;
  if (!userId) return;
  await notificationService.removeDevicePushTokenForLogout(userId, resolveExpoPushToken);
}

/** A failed sign-out may retain the live session: allow push recovery for it. */
export function restorePushRegistrationAfterLogoutFailure(userId: string | null | undefined): void {
  if (!userId) return;
  registeredFor = null;
  notificationService.resumePushRegistration(userId);
  const generation = notificationService.pushRegistrationGeneration(userId);
  void notificationsSwitchedOff().then((switchedOff) => {
    if (!switchedOff && notificationService.pushRegistrationGeneration(userId) === generation) {
      return registerPushTokenForUser(userId);
    }
  }).catch(() => {});
}

/** Outcome of a push-token registration attempt. */
export type PushRegistrationResult = 'registered' | 'denied' | 'error';

/**
 * Register this device's push token for `userId`.
 *
 * Exported because the settings screen must be able to re-register on
 * demand: turning the master notifications switch OFF deletes the token
 * row server-side, and turning it back ON has to put it back. Without
 * this the server had no token until the next cold start — meaning no
 * ride offers at all — while the switch sat there looking enabled.
 *
 * Distinguishes 'denied' from 'error' so the caller can tell an
 * actionable OS-permission problem from a transient failure.
 *
 * `promptIfNeeded` gates the OS permission dialog and defaults to FALSE.
 * Android 13+ shows the POST_NOTIFICATIONS dialog exactly once per
 * install: a denial there is permanent, recoverable only through system
 * Settings. This used to run unguarded from the root provider, so the
 * dialog fired seconds after login — before the driver had seen a single
 * ride offer — and two thirds of them denied it for good. Now only a
 * caller that has already explained the value (the soft-ask sheet, the
 * settings toggle) may pass true; everyone else silently registers the
 * token when permission happens to be granted already.
 */
export async function registerPushTokenForUser(
  userId: string,
  opts?: { promptIfNeeded?: boolean },
): Promise<PushRegistrationResult> {
  const generation = notificationService.pushRegistrationGeneration(userId);
  if (generation === null) return 'error';

  // Telemetry ONLY. Deliberately fire-and-forget and deliberately unable to
  // throw (see notificationService.recordPushRegistration): this function's
  // return value and timing must stay exactly what they were, or measuring the
  // problem would change it.
  const report = (outcome: PushRegistrationOutcome, detail?: string) => {
    try {
      void notificationService.recordPushRegistration({
        userId,
        app: 'driver',
        outcome,
        platform: Platform.OS,
        detail,
      });
    } catch {
      // Unreachable in a shipped bundle, and load-bearing anyway: this runs
      // inside the caller's try, so a throw here would turn a SUCCESSFUL
      // registration into 'error' — the measurement corrupting its own number.
    }
  };

  try {
    await ensureAndroidChannels();

    const permissions = await Notifications.getPermissionsAsync();
    let state = classifyPushPermission(permissions);

    if (state !== 'granted') {
      // Never burn the one-shot OS prompt from an unattended code path.
      if (!opts?.promptIfNeeded) {
        registeredFor = null;
        report(state);
        return 'denied';
      }
      state = classifyPushPermission(await Notifications.requestPermissionsAsync());
    }

    if (state !== 'granted') {
      // The phone blocks them, and send-push drops a token Expo calls
      // DeviceNotRegistered: once they are allowed again, register again.
      registeredFor = null;
      report(state);
      return 'denied';
    }

    // Retry ONLY the Expo round-trip, then fall back to our proxy.
    //
    // Its failure in production is a 403 from Google Cloud's edge in front of
    // exp.host, seen from a Cuban IP. The retry was built believing that block
    // was intermittent; the telemetry says otherwise (9 of 10 affected drivers
    // never held a token), so the retry is kept for genuinely flaky cases and
    // the proxy is what actually rescues the rest.
    //
    // The permission gates above stay OUTSIDE the loop on purpose: re-running
    // requestPermissionsAsync is a silent no-op after an answer and would touch
    // the one-shot-prompt semantics.
    let tokenData: Awaited<ReturnType<typeof Notifications.getExpoPushTokenAsync>> | undefined;
    let via = 'via=direct';
    for (let attempt = 0; attempt < PUSH_TOKEN_MAX_ATTEMPTS; attempt += 1) {
      try {
        tokenData = await Notifications.getExpoPushTokenAsync({
          projectId: Constants.expoConfig?.extra?.eas?.projectId,
        });
        break;
      } catch (err) {
        const lastAttempt = attempt === PUSH_TOKEN_MAX_ATTEMPTS - 1;
        if (lastAttempt || !isRetryablePushTokenError(err)) {
          // Direct is exhausted. The 403 that motivated all this is persistent
          // per device/network — measured 2026-09-12, 9 of the 10 drivers who
          // hit it had NEVER held a token — so retrying harder cannot help.
          // Ask a machine Expo will actually answer.
          if (shouldFallbackToProxy(err)) {
            tokenData = await mintTokenViaProxy();
            if (tokenData) {
              via = 'via=proxy';
              break;
            }
          }
          // Rethrow to the outer catch, which reports 'error' — NOT 'denied'.
          // The settings screens read 'denied' as "the OS refused" and answer
          // with a go-to-Settings alert, which cannot help someone whose
          // network is the problem.
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, pushTokenRetryDelayMs(attempt)));
      }
    }
    if (!tokenData) throw new Error('Expo push token unavailable after retries');

    if (notificationService.pushRegistrationGeneration(userId) !== generation) return 'error';
    await notificationService.registerPushToken(
      userId,
      tokenData.data,
      Platform.OS,
    );
    if (notificationService.pushRegistrationGeneration(userId) !== generation) return 'error';
    // 'via=' rides in detail rather than becoming a new `outcome` value: the
    // column has a CHECK and the driver_push_reachability view reads it.
    report('registered', via);
    await settleRegistration(userId, tokenData.data, generation);
    return 'registered';
  } catch (err) {
    registeredFor = null;
    report('error', describePushError(err));
    return 'error';
  }
}

export function useNotificationSetup(userId: string | null | undefined) {
  const responseListenerRef = useRef<Notifications.EventSubscription | null>(null);

  useEffect(() => {
    if (!userId) return;
    notificationService.resumePushRegistration(userId);

    let cancelled = false;

    async function register() {
      try {
        // Before the pref gate on purpose — see ensureAndroidChannels.
        await ensureAndroidChannels();

        const pref = await AsyncStorage.getItem(NOTIF_PREF_KEY);
        if (pref === 'false') return;

        // Never spend the OS prompt from here (TG-74, 2026-12-09). The
        // 2026-09-10 change asked from this effect while the permission was
        // undetermined, so the system dialog appeared on top of our own
        // "Activa las notificaciones" sheet (and, in the client, on top of the
        // tour): a refusal there made the sheet useless. The one-shot prompt
        // is now spent only by an explicit tap: "Activar" in
        // NotificationPermissionSheet (or the settings switch / "Avísame").
        // This path still registers the token whenever permission is already
        // granted, retries on foreground, and reports the permission state
        // (never_asked / denied / blocked) to push_registration_status, so the
        // measurement keeps working.
        await registerPushTokenForUser(userId!, { promptIfNeeded: false });
      } catch {
        // Silent — notifications are best-effort
      }
    }

    register();

    // Back to the front: register again unless this phone's token is known to be
    // in place for this user. That covers coming back from system Settings with
    // the permission (the only recovery after a denial), a registration that
    // failed, and the settings switch turned off and on again in between
    // (PR #1466). register() reads the switch first, so nothing registers while
    // it is off; once the token is in place this only reads the permission.
    const registerIfMissing = async () => {
      if (registeredFor !== userId) {
        register();
        return;
      }
      // In place, but the phone may have blocked notifications while the app was
      // away. Forget it, so it is registered again once they are allowed.
      try {
        const { granted } = await Notifications.getPermissionsAsync();
        if (!granted && registeredFor === userId) registeredFor = null;
      } catch {
        // The next start registers it anyway.
      }
    };

    // A new device token: FCM or APNs rotated it. Expo follows the change by
    // itself only on the direct path; through our proxy it keeps the old one,
    // send-push gets DeviceNotRegistered and drops the row. So register again.
    // Every read of the token fires this too (getExpoPushTokenAsync reads it,
    // PushTokenModule.kt), so only a token different from the last one counts.
    let deviceToken: string | null = null;
    const tokenSubscription = Notifications.addPushTokenListener(({ data }) => {
      const next = String(data);
      const changed = deviceToken !== null && deviceToken !== next;
      deviceToken = next;
      if (!changed) return;
      registeredFor = null;
      register();
    });

    // The saved language is applied after the app starts, and the driver can
    // change it in Settings: the channel names follow it.
    const renameChannels = () => {
      ensureAndroidChannels().catch(() => {
        // Only the names stay in the previous language.
      });
    };
    i18next.on('languageChanged', renameChannels);

    // Handle notification taps (app in background). Claimed by identifier, so the
    // cold-start read below (which runs again whenever userId changes) cannot replay it.
    responseListenerRef.current = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        if (!claimNotificationResponse(response.notification.request.identifier)) return;
        const data = response.notification.request.content.data;
        handleNotificationNavigation(data as Record<string, unknown>);
        if (isRideAssignedPush(data)) emitRideAssignedPush();
      },
    );

    // Support assigned a ride while the app is open (00628): load it without waiting for a tap.
    const receivedListener = Notifications.addNotificationReceivedListener((notification) => {
      if (isRideAssignedPush(notification.request.content.data)) emitRideAssignedPush();
    });

    // Handle cold-start: notification that launched the app
    // getLastNotificationResponseAsync is not available on web. It keeps returning the
    // same last tap for the life of the process, so each one is handled once.
    (Platform.OS !== 'web' ? Notifications.getLastNotificationResponseAsync() : Promise.resolve(null)).then((response) => {
      if (response && !cancelled && claimNotificationResponse(response.notification.request.identifier)) {
        const data = response.notification.request.content.data;
        handleNotificationNavigation(data as Record<string, unknown>);
        if (isRideAssignedPush(data)) emitRideAssignedPush();
      }
    });

    // Clear badge when app comes to foreground
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void clearAppBadge();
        void registerIfMissing();
      }
    });

    // Clear badge on initial mount too
    void clearAppBadge();

    return () => {
      cancelled = true;
      i18next.off('languageChanged', renameChannels);
      responseListenerRef.current?.remove();
      receivedListener.remove();
      tokenSubscription.remove();
      appStateSubscription.remove();
    };
  }, [userId]);
}
