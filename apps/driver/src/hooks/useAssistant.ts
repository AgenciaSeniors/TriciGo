import { useCallback, useEffect } from 'react';
import { assistantService, MAX_ASSISTANT_QUESTION, useAssistantChat, type AssistantChat, type AssistantExchange } from '@tricigo/api';
import type { AssistantCharacter, AssistantLocale, MyAssistant } from '@tricigo/types';
import { newUuid } from '@/lib/device';
import { chooseCharacter, loadCharacter, refreshAssistantOpen, useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { isFinishedTripStatus } from '@/utils/rideActionOutcome';
import { useRefreshOnFocus } from './useRefreshOnFocus';

export const MAX_QUESTION = MAX_ASSISTANT_QUESTION;

/** Whom the driver chose last on this phone, and how to change it. */
export function useAssistantCharacter(userId: string | undefined): [AssistantCharacter | null | undefined, (character: AssistantCharacter) => void] {
  const character = useAssistantStore((state) => (userId && state.userId === userId ? state.character : undefined));
  useEffect(() => { if (userId) void loadCharacter(userId); }, [userId]);
  const choose = useCallback((next: AssistantCharacter) => { if (userId) chooseCharacter(userId, next); }, [userId]);
  return [character, choose];
}

/** For the other screens: null until the server says that La Piquera is open, and during a trip. */
export function useAssistantEntry(): { character: AssistantCharacter | null } | null {
  const userId = useAuthStore((state) => state.user?.id);
  const [character] = useAssistantCharacter(userId);
  const open = useAssistantStore((state) => state.open && state.userId === userId);
  const onTrip = useDriverRideStore((state) => !!state.activeTrip && !isFinishedTripStatus(state.activeTrip.status));
  useRefreshOnFocus(useCallback(() => { if (userId) void refreshAssistantOpen(userId); }, [userId]));
  return open && !onTrip ? { character: character ?? null } : null;
}

export type Exchange = AssistantExchange;
export type Assistant = AssistantChat<Extract<MyAssistant, { available: true }>>;

/** For one character: whoever draws it mounts another one for another character (`key`). */
export function useAssistant(character: AssistantCharacter, locale: AssistantLocale): Assistant {
  const chat = useAssistantChat<Extract<MyAssistant, { available: true }>>({
    load: () => assistantService.getMine(true),
    send: (question) => assistantService.ask({ character, locale, ...question }),
    newId: newUuid,
    // What another character said is not theirs.
    continues: (mine) => mine.conversation?.character === character,
  });
  useRefreshOnFocus(chat.reload);
  return chat;
}
