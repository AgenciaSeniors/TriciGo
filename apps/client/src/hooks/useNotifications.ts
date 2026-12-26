import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { getGuestRidesEnabled, notificationService, rideService } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import {
  classifyPushPermission,
  describePushError,
  isRetryablePushTokenError,
  shouldFallbackToProxy,
  pushTokenRetryDelayMs,
  PUSH_TOKEN_MAX_ATTEMPTS,
  isSilentPush,
  isLiveActiveRide,
  isScheduledPriceNotice,
} from '@tricigo/utils';
import type { PushRegistrationOutcome } from '@tricigo/utils';
import { Platform, AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { clearAppBadge, ensureAndroidRidesChannel } from '@/lib/appNotifications';
import { fleetUpdateRoute } from '@/utils/fleetPush';
import { openSupportPanelLink } from '@/utils/supportPanel';
import { supportTicketRoute } from '@tricigo/utils/supportTicketPush';
import { riderDisputeRoute } from '@tricigo/utils/disputePush';
import { walletNotificationRoute } from '@/utils/walletPush';

const NOTIF_PREF_KEY = '@tricigo/notifications_enabled';

/**
 * The four on-device toggles the notification handler below consults.
 * These are the ONLY values that gate whether a notification is shown.
 */
export const LOCAL_NOTIF_KEYS = {
  rides: '@tricigo/notif_rides',
  chat: '@tricigo/notif_chat',
  wallet: '@tricigo/notif_wallet',
  promos: '@tricigo/notif_promos',
} as const;

/**
 * Maps a `notification_preferences` column (what the settings screen
 * persists, and what the web writes too) to the on-device key that
 * actually enforces it.
 *
 * This mapping exists because the two halves were built and never
 * connected: the handler read these four keys, the settings screen only
 * ever wrote the server columns under different names, so `getItem`
 * always returned null and no category toggle suppressed anything.
 *
 * Kept here, next to the handler that consumes the keys, so the mapping
 * cannot drift away from its only enforcement point.
 *
 * `driver_approval` is intentionally absent: it is a driver-only
 * category, never delivered to a passenger, so it has no local key.
 */
export const SERVER_PREF_TO_LOCAL_KEY = {
  ride_updates: LOCAL_NOTIF_KEYS.rides,
  chat_messages: LOCAL_NOTIF_KEYS.chat,
  payment_updates: LOCAL_NOTIF_KEYS.wallet,
  promotions: LOCAL_NOTIF_KEYS.promos,
} as const;

export type ServerNotifPref = keyof typeof SERVER_PREF_TO_LOCAL_KEY;

/**
 * Mirror server-side preferences onto the device keys the handler reads.
 * Call after loading preferences, and whenever one is toggled, so a
 * change made here or on another device actually takes effect.
 */
export async function syncNotifPrefsToDevice(
  prefs: Partial<Record<ServerNotifPref, boolean>>,
): Promise<void> {
  await Promise.all(
    (Object.entries(prefs) as [ServerNotifPref, boolean | undefined][]).map(
      ([pref, value]) => {
        const key = SERVER_PREF_TO_LOCAL_KEY[pref];
        if (!key || typeof value !== 'boolean') return Promise.resolve();
        return AsyncStorage.setItem(key, String(value)).catch(() => {});
      },
    ),
  );
}

/**
 * Read the on-device preferences. Used by the settings screen to paint
 * the switches from the values that are actually in force, instead of
 * defaulting everything to "on" until the server responds.
 */
export async function readDeviceNotifPrefs(): Promise<Record<ServerNotifPref, boolean>> {
  const prefs = Object.keys(SERVER_PREF_TO_LOCAL_KEY) as ServerNotifPref[];
  const entries = await Promise.all(
    prefs.map(async (pref) => {
      const stored = await AsyncStorage.getItem(SERVER_PREF_TO_LOCAL_KEY[pref]).catch(() => null);
      // Absent means "never turned off" — the handler treats anything
      // other than the string 'false' as enabled.
      return [pref, stored !== 'false'] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<ServerNotifPref, boolean>;
}

// Preference keys for granular filtering. Multiple notification
// `data.type` values can map to the same toggle when they belong to
// the same UX category (e.g. all ride-related events share the
// rides toggle). Without these aliases, a new type like
// 'wallet_recharge' would bypass the user's "wallet" preference
// because PREF_KEYS['wallet_recharge'] would be undefined and the
// handler defaults to shouldShowAlert: true.
// MUST stay a superset of `FILTERABLE_CATEGORY_TO_PREF` in
// `supabase/functions/send-push/index.ts`. That map decides what the server
// refuses to send; this one is the last line of defence for anything already
// on the device — which is precisely what matters while the two sides briefly
// disagree (offline toggle, a push in flight when the preference changed).
// A category the server can filter but this map omits is silently presented.
const PREF_KEYS: Record<string, string> = {
  // Ride lifecycle
  ride: LOCAL_NOTIF_KEYS.rides,
  ride_matching: LOCAL_NOTIF_KEYS.rides,
  proximity: LOCAL_NOTIF_KEYS.rides,
  scheduled_ride: LOCAL_NOTIF_KEYS.rides,
  ride_updates: LOCAL_NOTIF_KEYS.rides, // legacy category, still emitted
  // Chat
  chat: LOCAL_NOTIF_KEYS.chat,
  // Wallet / payments
  wallet: LOCAL_NOTIF_KEYS.wallet,
  payment: LOCAL_NOTIF_KEYS.wallet,
  wallet_recharge: LOCAL_NOTIF_KEYS.wallet,
  wallet_recharge_refund: LOCAL_NOTIF_KEYS.wallet,
  wallet_credit: LOCAL_NOTIF_KEYS.wallet,
  wallet_debit: LOCAL_NOTIF_KEYS.wallet,
  // Marketing / content (admin novedades, blog, promos)
  promo: LOCAL_NOTIF_KEYS.promos,
  announcement: LOCAL_NOTIF_KEYS.promos,
  blog: LOCAL_NOTIF_KEYS.promos,
  news: LOCAL_NOTIF_KEYS.promos,
  campaign: LOCAL_NOTIF_KEYS.promos,
};

// THE notification handler for this app — there must be exactly one.
// `setNotificationHandler` replaces the global handler instead of adding
// to it, so a second call anywhere silently disables everything below.
// `src/services/push.service.ts` used to make one and, being imported
// later by the root layout, won: preferences were never consulted in the
// foreground. Its handler is gone; keep it that way.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    // Data-only messages for the DRIVER app's background task (ride_offer_launch,
    // the driver_keepalive nudge) can reach the client too when the same
    // account is logged into both apps (user_devices doesn't distinguish
    // apps). They have no title/body — presenting one would drop an EMPTY
    // notification in the tray. Never show them here.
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

let rideNavigationRequest = 0;

// Keep the tap separate from the ride restored by the single-ride watcher.
let pendingOwnRideNotification: Ride | null = null;

export function getOwnRideNotificationTarget(userId: string): Ride | null {
  return pendingOwnRideNotification?.customer_id === userId ? pendingOwnRideNotification : null;
}

export function clearOwnRideNotificationTarget(ride: Ride) {
  if (pendingOwnRideNotification === ride) pendingOwnRideNotification = null;
}

/** The rating of a completed ride with one ride followed, as `checkActive` restores it after a restart. */
async function openSingleRideReview(rideId: string, userId: string, request: number) {
  const detail = await rideService.getRideWithDriver(rideId).catch(() => null);
  if (!detail || detail.status !== 'completed' || detail.customer_id !== userId
    || useAuthStore.getState().user?.id !== userId || request !== rideNavigationRequest) return;
  const state = useRideStore.getState();
  if (state.closedReviewIds[detail.id]) return;
  if (state.guestRidesEnabled || state.trackingRideSlots) {
    // The rides were read meanwhile and now several are followed: the rating waits with the others.
    state.queueRideReview(detail);
    state.selectRide(detail.id);
    return;
  }
  state.setActiveRide(detail);
  state.setRideWithDriver(detail);
  state.setFlowStep('completed');
  // Kept across a restart, and read by the restore if a guest ride turns up (rideWatcher).
  await AsyncStorage.setItem('@tricigo/pending_review_ride_id', detail.id).catch(() => {});
}

async function selectNotificationRide(rideId: string) {
  const request = ++rideNavigationRequest;
  pendingOwnRideNotification = null;
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return;
  // The ride first, whatever the switch says: off only stops new guest bookings, and a cold start from the
  // notification arrives before the store knows the switch or the guest ride (TG-10 review v2, B2).
  const ride = await rideService.getRideById(rideId, userId).catch(() => null);
  if (!ride || ride.customer_id !== userId || useAuthStore.getState().user?.id !== userId
    || request !== rideNavigationRequest) return;
  const { guestRidesEnabled, trackingRideSlots } = useRideStore.getState();
  if (!guestRidesEnabled && !trackingRideSlots && ride.requester_rides_along !== false) {
    // The switch may be on before the store has read it. A guest ride skips
    // this check because selecting it starts the plural watcher (useRideInit).
    const switchOn = await getGuestRidesEnabled();
    if (useAuthStore.getState().user?.id !== userId || request !== rideNavigationRequest) return;
    if (!switchOn) {
      if (ride.status === 'completed') {
        await openSingleRideReview(ride.id, userId, request);
        return;
      }
      if (ride.status === 'canceled' || ride.status === 'disputed' || !isLiveActiveRide(ride, Date.now())) return;
      if (!useRideStore.getState().trackingRideSlots) {
        pendingOwnRideNotification = ride;
        return;
      }
    } else useRideStore.setState({ guestRidesEnabled: true });
  }
  const state = useRideStore.getState();
  if (ride.status === 'completed') {
    state.queueRideReview(ride);
  } else if (ride.status === 'canceled' || ride.status === 'disputed') {
    state.dismissRide(ride.id);
    return;
  } else if (ride.is_scheduled && ride.scheduled_notified === false) {
    return;
  } else {
    state.replaceActiveRides({ ...state.activeRidesById, [ride.id]: ride });
  }
  state.selectRide(ride.id);
}

/** Navigate to the appropriate screen based on notification data */
function handleNotificationNavigation(data: Record<string, unknown> | undefined) {
  // A support alert sent to an operator: open the ride in the panel, not this app's home.
  if (openSupportPanelLink(data)) return;
  // Moto Deportiva "ya está disponible" notice: open the home/selection screen.
  if (data?.content_type === 'moto_deportiva') {
    router.push('/(tabs)');
    return;
  }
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
  // Somebody opened a dispute over the person's ride (00865): open the ride, which shows it.
  const disputeRoute = riderDisputeRoute(data);
  if (disputeRoute) {
    router.push(disputeRoute);
    return;
  }

  // The price of a ride for later (00873): its detail has the question. The home knows nothing of it yet.
  if (isScheduledPriceNotice(data) && typeof data.ride_id === 'string') {
    router.push(`/ride/${data.ride_id}`);
    return;
  }

  switch (data.type) {
    case 'ride':
    case 'ride_matching':
    case 'proximity':
      router.push('/(tabs)');
      if (typeof data.ride_id === 'string') void selectNotificationRide(data.ride_id);
      break;
    case 'chat':
      if (data.ride_id) {
        router.push(`/chat/${data.ride_id}`);
      }
      break;
    case 'wallet':
    case 'payment':
    case 'wallet_recharge':
    case 'wallet_recharge_refund':
    case 'wallet_credit':
    case 'wallet_debit':
      // wallet_credit/debit are sent by gifts/tips/payments (e.g. 00393).
      // Without these cases a tapped wallet push was a dead no-op.
      router.push(walletNotificationRoute(data));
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
 * this the server had no token until the next cold start, while the
 * switch sat there looking enabled.
 *
 * Overlaps with `registerForPushNotifications()` in
 * `src/services/push.service.ts`, which the root layout calls once at
 * startup. They are kept separate on purpose: that one resolves the user
 * from the session and returns a token, this one takes an explicit
 * userId and reports WHY it failed, which is what the settings toggle
 * needs in order to react.
 *
 * Distinguishes 'denied' from 'error' so the caller can tell an
 * actionable OS-permission problem from a transient failure.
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
        app: 'client',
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
    // Before the permission check: a rider who grants it mid-session needs the
    // channel now, not after the next cold start (QA R3-07).
    await ensureAndroidRidesChannel();

    const permissions = await Notifications.getPermissionsAsync();
    let state = classifyPushPermission(permissions);

    if (state !== 'granted') {
      // Never burn the one-shot OS prompt from an unattended code path —
      // Android 13+ asks once per install and a denial is permanent. See
      // registerForPushNotifications in services/push.service.ts.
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
    // the proxy is what actually rescues the rest. A passenger without a token
    // never learns their driver arrived.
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
          // The settings screen reads 'denied' as "the OS refused" and answers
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

    // Handle notification taps (app in background)
    responseListenerRef.current = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data;
        handleNotificationNavigation(data as Record<string, unknown>);
      },
    );

    // Handle cold-start: notification that launched the app
    // getLastNotificationResponseAsync is not available on web
    (Platform.OS !== 'web' ? Notifications.getLastNotificationResponseAsync() : Promise.resolve(null)).then((response) => {
      if (response && !cancelled) {
        const data = response.notification.request.content.data;
        handleNotificationNavigation(data as Record<string, unknown>);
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
      responseListenerRef.current?.remove();
      tokenSubscription.remove();
      appStateSubscription.remove();
    };
  }, [userId]);
}
