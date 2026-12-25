import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { riderAssistantService, useAssistantChat, type AssistantChat, type AssistantExchange } from '@tricigo/api';
import type { AssistantLocale, MyRiderAssistant, RiderAssistantAction, RiderAssistantCharacter } from '@tricigo/types';
import { isRiderCharacter } from '@tricigo/utils';
import { newUuid } from '@/lib/device';
import { useRefreshOnFocus } from './useRefreshOnFocus';

type Mine = Extract<MyRiderAssistant, { available: true }>;
export type Assistant = AssistantChat<Mine, RiderAssistantAction>;
export type Exchange = AssistantExchange<RiderAssistantAction>;

/** The conversation of the passenger with the assistant (TG-38, 00831). Without a character, it is the app that answers. */
export function useAssistant(locale: AssistantLocale, character: RiderAssistantCharacter | null): Assistant {
  const chat = useAssistantChat<Mine, RiderAssistantAction>({
    load: () => riderAssistantService.getMine(true),
    send: (question) => riderAssistantService.ask({ locale, character: character ?? undefined, ...question }),
    newId: newUuid,
    // What another one said is not theirs.
    continues: (mine) => mine.conversation?.character === (character ?? 'tricigo'),
  });
  useRefreshOnFocus(chat.reload);
  return chat;
}

/** Whom each account chose last on this phone. undefined while it is read, null for who chose nobody. */
export function useRiderCharacter(userId: string | undefined): [RiderAssistantCharacter | null | undefined, (character: RiderAssistantCharacter) => void] {
  const [saved, setSaved] = useState<{ of: string; character: RiderAssistantCharacter | null }>();
  const key = `@tricigo/rider_assistant_character:${userId}`;
  useEffect(() => {
    if (!userId) return;
    let current = true;
    AsyncStorage.getItem(key).catch(() => null).then((character) => {
      if (current) setSaved({ of: userId, character: isRiderCharacter(character) ? character : null });
    });
    return () => { current = false; };
  }, [key, userId]);
  const choose = useCallback((character: RiderAssistantCharacter) => {
    if (!userId) return;
    setSaved({ of: userId, character });
    AsyncStorage.setItem(key, character).catch(() => {});
  }, [key, userId]);
  return [saved && saved.of === userId ? saved.character : undefined, choose];
}

/** Whether to offer it on another screen: never until the server says yes. Without a network, what was known stays. */
export function useAssistantOpen(): boolean {
  const [open, setOpen] = useState(false);
  const reads = useRef(0);
  useRefreshOnFocus(useCallback(() => {
    const read = ++reads.current;
    riderAssistantService.getMine().then(({ available }) => { if (read === reads.current) setOpen(available); }, () => {});
  }, []));
  useEffect(() => () => { reads.current++; }, []);
  return open;
}
