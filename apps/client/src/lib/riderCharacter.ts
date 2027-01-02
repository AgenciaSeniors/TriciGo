// Whom each account chose to talk to in La Parada (TG-38), on this phone. app-providers imports it: the
// choice of an account that is deleted goes with it, also if nobody opened Help since the app started.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { onAccountDeleted } from '@tricigo/api';
import type { RiderAssistantCharacter } from '@tricigo/types';
import { isRiderCharacter } from '@tricigo/utils';

const keyOf = (userId: string) => `@tricigo/rider_assistant_character:${userId}`;

/** null for who chose nobody, and when the phone cannot say. */
export async function readRiderCharacter(userId: string): Promise<RiderAssistantCharacter | null> {
  const character = await AsyncStorage.getItem(keyOf(userId)).catch(() => null);
  return isRiderCharacter(character) ? character : null;
}

export function saveRiderCharacter(userId: string, character: RiderAssistantCharacter): void {
  AsyncStorage.setItem(keyOf(userId), character).catch(() => {});
}

onAccountDeleted((userId) => AsyncStorage.removeItem(keyOf(userId)));
