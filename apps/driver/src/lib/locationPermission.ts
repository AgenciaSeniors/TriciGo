import * as Location from 'expo-location';
import { openingGone } from '@tricigo/ui/motion/openingCover';

/**
 * The foreground location permission, asking only when it is not granted yet.
 *
 * With the permission already granted Android still opens and closes its
 * permission activity (QA R3-06). At every start that paused the app in the
 * middle of its opening. And the question itself is a window of the system: it
 * waits for the opening to leave instead of covering it (TG-457).
 */
export async function ensureForegroundLocationPermission(): Promise<Location.PermissionStatus> {
  try {
    const current = await Location.getForegroundPermissionsAsync();
    if (current.status === 'granted') return current.status;
  } catch {
    // Fall through to asking: that is what this did before.
  }
  await openingGone();
  const { status } = await Location.requestForegroundPermissionsAsync();
  return status;
}
