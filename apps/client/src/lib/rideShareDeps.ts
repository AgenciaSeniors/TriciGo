import { Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ShareRideLinkDeps } from './sharedTrip';

/**
 * `shareRideLink` dependencies for the app: the system share sheet and
 * AsyncStorage. `markShared` updates the ride screen when it is open; a screen
 * without the "Viaje compartido" indicator leaves it out, and the ride screen
 * reads the stored mark when it gets the focus back.
 */
export function rideShareDeps(markShared: () => void = () => {}): ShareRideLinkDeps {
  return {
    share: (content) => Share.share(content),
    sharedAction: Share.sharedAction,
    remember: (key) => AsyncStorage.setItem(key, '1'),
    markShared,
  };
}
