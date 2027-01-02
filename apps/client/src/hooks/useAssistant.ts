import { useCallback, useEffect, useRef, useState } from 'react';
import { riderAssistantService, useAssistantChat, type AssistantChat, type AssistantExchange } from '@tricigo/api';
import type { AssistantLocale, MyRiderAssistant, RiderAssistantAction, RiderAssistantCharacter } from '@tricigo/types';
import { newUuid } from '@/lib/device';
import { readRiderCharacter, saveRiderCharacter } from '@/lib/riderCharacter';
import { useRefreshOnFocus } from './useRefreshOnFocus';

type Mine = Extract<MyRiderAssistant, { available: true }>;
export type Assistant = AssistantChat<Mine, RiderAssistantAction>;
export type Exchange = AssistantExchange<RiderAssistantAction>;

/** The conversation of the passenger with the assistant (TG-38, 00886). */
export function useAssistant(locale: AssistantLocale, character: RiderAssistantCharacter): Assistant {
  const chat = useAssistantChat<Mine, RiderAssistantAction>({
    load: () => riderAssistantService.getMine(true),
    send: (question) => riderAssistantService.ask({ locale, character, ...question }),
    newId: newUuid,
    // What another one said is not theirs.
    continues: (mine) => mine.conversation?.character === character,
  });
  useRefreshOnFocus(chat.reload);
  return chat;
}

/** Whom each account chose last on this phone. undefined while it is read, null for who chose nobody. */
export function useRiderCharacter(userId: string | undefined): [RiderAssistantCharacter | null | undefined, (character: RiderAssistantCharacter) => void] {
  const [saved, setSaved] = useState<{ of: string; character: RiderAssistantCharacter | null }>();
  useEffect(() => {
    if (!userId) return;
    let current = true;
    void readRiderCharacter(userId).then((character) => { if (current) setSaved({ of: userId, character }); });
    return () => { current = false; };
  }, [userId]);
  const choose = useCallback((character: RiderAssistantCharacter) => {
    if (!userId) return;
    setSaved({ of: userId, character });
    saveRiderCharacter(userId, character);
  }, [userId]);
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
