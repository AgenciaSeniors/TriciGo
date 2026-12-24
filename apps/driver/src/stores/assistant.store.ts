import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { assistantService } from '@tricigo/api';
import { isAssistantCharacter } from '@tricigo/utils';
import type { AssistantCharacter } from '@tricigo/types';

interface AssistantState {
  /** Whose the rest is: another account on the same phone starts from nothing. */
  userId: string | null;
  /** Whom they chose last on this phone. undefined while it is read, null the first time. */
  character: AssistantCharacter | null | undefined;
  /** Whether to offer it on the other screens. Never until the server says yes. */
  open: boolean;
}

/** One place for every screen with a way to La Piquera: a new face changes in all of them at once. */
export const useAssistantStore = create<AssistantState>(() => ({ userId: null, character: undefined, open: false }));

const storageKey = (userId: string) => `@tricigo/assistant_character:${userId}`;
const current = (userId: string) => useAssistantStore.getState().userId === userId;

export async function loadCharacter(userId: string): Promise<void> {
  if (!current(userId)) useAssistantStore.setState({ userId, character: undefined, open: false });
  if (useAssistantStore.getState().character !== undefined) return;
  const saved = await AsyncStorage.getItem(storageKey(userId)).catch(() => null);
  if (current(userId) && useAssistantStore.getState().character === undefined) {
    useAssistantStore.setState({ character: isAssistantCharacter(saved) ? saved : null });
  }
}

export function chooseCharacter(userId: string, character: AssistantCharacter): void {
  if (current(userId)) useAssistantStore.setState({ character });
  AsyncStorage.setItem(storageKey(userId), character).catch(() => {});
}

let asked = 0;
/** What the conversation found is newer than what another screen was still asking. */
export function setAssistantOpen(userId: string, open: boolean): void {
  asked++;
  if (current(userId)) useAssistantStore.setState({ open });
}

/** Asks the server again. Without a network, what was known stays. */
export async function refreshAssistantOpen(userId: string): Promise<void> {
  const mine = ++asked;
  try {
    const { available } = await assistantService.getMine();
    if (mine === asked) setAssistantOpen(userId, available);
  } catch { /* the next screen asks again */ }
}
