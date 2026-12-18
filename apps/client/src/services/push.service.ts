import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { getSupabaseClient, notificationService } from '@tricigo/api';
import { notificationsSwitchedOff, resolveExpoPushToken } from '@/hooks/useNotifications';
import { ensureAndroidRidesChannel } from '@/lib/appNotifications';

// NOTE: this module deliberately no longer calls setNotificationHandler.
//
// It used to, and because `setNotificationHandler` REPLACES the global
// handler rather than adding one, the last module evaluated won. The
// root layout imports `@/providers/app-providers` (which pulls in
// hooks/useNotifications) at line 25 and this file at line 38, so THIS
// handler overwrote the one in useNotifications — and this one only
// gated `ride_offer_launch`. It consulted neither the master
// notifications toggle nor the per-category preferences, so foreground
// presentation ignored every notification setting the user had chosen.
//
// The single handler now lives in `src/hooks/useNotifications.ts`, which
// is always loaded: `app-providers.tsx` mounts `useNotificationSetup()`
// at the app root. Keep it that way — do not reintroduce a handler here,
// or the preferences silently stop being enforced again.

/**
 * `promptIfNeeded` gates the OS permission dialog and defaults to FALSE.
 * Android 13+ shows the POST_NOTIFICATIONS dialog exactly once per install:
 * a denial there is permanent, recoverable only through system Settings.
 * The root layout calls this on mount with no session of any kind, so the
 * dialog used to fire the first time the app was ever opened — before the
 * passenger had signed up or seen a single screen — and three quarters of
 * them denied it for good. Only a caller that has already explained the
 * value (the soft-ask sheet, the settings toggle) may pass true; everyone
 * else registers the token when permission happens to be granted already.
 */
export async function registerForPushNotifications(
  opts?: { promptIfNeeded?: boolean },
): Promise<string | null> {
  // First, on every launch: the channel needs no permission and no physical
  // device, and the local ride notifications use it (QA R3-07).
  await ensureAndroidRidesChannel().catch(() => {});

  // Switched off in this app's settings: no token, whatever the phone allows.
  // The root layout runs this on every start, so without it the token deleted
  // by the switch came back at the next launch.
  if (await notificationsSwitchedOff()) return null;

  if (!Device.isDevice) {
    console.warn('Push notifications require a physical device');
    return null;
  }

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;

  if (existingStatus !== 'granted') {
    // Never burn the one-shot OS prompt from an unattended code path.
    if (!opts?.promptIfNeeded) return null;
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    return null;
  }

  try {
    // Straight from Expo, falling back to our proxy when this phone's ISP gets
    // a 403 from Google Cloud's edge in front of exp.host. projectId is passed
    // explicitly in there so minting never relies on autodetect (which breaks
    // in bare/prebuild dev-client contexts).
    const token = await resolveExpoPushToken();
    if (!token) return null;
    // Save to user_devices table via notificationService
    const supabase = getSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      await notificationService.registerPushToken(user.id, token, Platform.OS);
    }
    return token;
  } catch (error) {
    console.warn('Failed to get push token:', error);
    return null;
  }
}

export async function scheduleLocalNotification(title: string, body: string, rideId?: string): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: {
      title,
      body,
      ...(rideId && { data: { type: 'ride', ride_id: rideId } }),
      // Omit sound instead of passing null — same muted behavior,
      // satisfies the NotificationContentInput type.
    },
    trigger: Platform.OS === 'android' ? { channelId: 'rides' } : null, // immediate
  });
}
