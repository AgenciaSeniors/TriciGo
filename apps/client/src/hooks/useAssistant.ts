import { useCallback, useEffect, useRef, useState } from 'react';
import { riderAssistantService, useAssistantChat, type AssistantChat, type AssistantExchange } from '@tricigo/api';
import type { AssistantLocale, MyRiderAssistant, RiderAssistantAction } from '@tricigo/types';
import { newUuid } from '@/lib/device';
import { useRefreshOnFocus } from './useRefreshOnFocus';

type Mine = Extract<MyRiderAssistant, { available: true }>;
export type Assistant = AssistantChat<Mine, RiderAssistantAction>;
export type Exchange = AssistantExchange<RiderAssistantAction>;

/** The conversation of the passenger with the assistant (TG-38, 00831). */
export function useAssistant(locale: AssistantLocale): Assistant {
  const chat = useAssistantChat<Mine, RiderAssistantAction>({
    load: () => riderAssistantService.getMine(true),
    send: (question) => riderAssistantService.ask({ locale, ...question }),
    newId: newUuid,
  });
  useRefreshOnFocus(chat.reload);
  return chat;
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
