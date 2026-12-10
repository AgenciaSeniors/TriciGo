import { Platform, TurboModuleRegistry, type TurboModule } from 'react-native';
import * as Notifications from 'expo-notifications';
import { classifyPushPermission, type PushPermissionState } from '@tricigo/utils';

type NativePermissions = TurboModule & {
  shouldShowRequestPermissionRationale(permission: string): Promise<boolean>;
};

/**
 * What the phone says about the notification permission, with "never asked"
 * right on Android too. Same file in the passenger app.
 *
 * On Android 13+ notifications start off, and expo-notifications answers
 * 'denied' for that, so a phone that was never asked looked like a refusal:
 * our sheet opened Settings and the system's question never came up. Android
 * tells them apart: it only wants an explanation first after a refusal.
 * A refusal it will not ask about again already comes as 'blocked'.
 */
export async function readPushPermission(): Promise<PushPermissionState> {
  const state = classifyPushPermission(await Notifications.getPermissionsAsync());
  if (Platform.OS !== 'android' || state !== 'denied') return state;
  try {
    const refused = await TurboModuleRegistry.get<NativePermissions>('PermissionsAndroid')
      ?.shouldShowRequestPermissionRationale('android.permission.POST_NOTIFICATIONS');
    return refused === false ? 'never_asked' : 'denied';
  } catch {
    return 'denied';
  }
}
