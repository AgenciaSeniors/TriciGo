import { useCallback, useEffect, useRef, useState } from 'react';
import { assistantService } from '@tricigo/api';
import type { AssistantAnswer, AssistantCharacter, AssistantLocale, AssistantTurn, MyAssistant } from '@tricigo/types';
import { newUuid } from '@/lib/device';
import { chooseCharacter, loadCharacter, refreshAssistantOpen, useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from './useRefreshOnFocus';

/** The most a question can be; the function refuses a longer one. */
export const MAX_QUESTION = 500;

/** Whom the driver chose last on this phone, and how to change it. */
export function useAssistantCharacter(userId: string | undefined): [AssistantCharacter | null | undefined, (character: AssistantCharacter) => void] {
  const character = useAssistantStore((state) => (userId && state.userId === userId ? state.character : undefined));
  useEffect(() => { if (userId) void loadCharacter(userId); }, [userId]);
  const choose = useCallback((next: AssistantCharacter) => { if (userId) chooseCharacter(userId, next); }, [userId]);
  return [character, choose];
}

/** For the other screens: null until the server says that La Piquera is open. */
export function useAssistantEntry(): { character: AssistantCharacter | null } | null {
  const userId = useAuthStore((state) => state.user?.id);
  const [character] = useAssistantCharacter(userId);
  const open = useAssistantStore((state) => state.open && state.userId === userId);
  useRefreshOnFocus(useCallback(() => { if (userId) void refreshAssistantOpen(userId); }, [userId]));
  return open ? { character: character ?? null } : null;
}

export interface Exchange {
  /** The id of the question: sending it again with the same id does not ask twice. */
  id: string;
  question: string;
  status: 'waiting' | 'answered' | 'offline' | 'busy' | 'failed' | 'limit';
  turnId?: string;
  answer?: AssistantAnswer;
  limit?: number;
}

export interface Assistant {
  /** unreachable: it could not be asked. The question can be written anyway. */
  access: 'loading' | 'open' | 'closed' | 'unreachable';
  mine: Extract<MyAssistant, { available: true }> | null;
  exchange: Exchange | null;
  /** What was said before in this conversation, the oldest first. */
  earlier: Array<{ id: string; question: string; text: string }>;
  remaining: number | null;
  ask: (question: string) => void;
  /** Back to the greeting, keeping what was said. */
  reset: () => void;
  reload: () => void;
}

const said = (turn: AssistantTurn) => ({ id: turn.id, question: turn.question, text: turn.answer.text });

export function useAssistant(character: AssistantCharacter, locale: AssistantLocale): Assistant {
  const [access, setAccess] = useState<Assistant['access']>('loading');
  const [mine, setMine] = useState<Assistant['mine']>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const [earlier, setEarlier] = useState<Assistant['earlier']>([]);
  const conversation = useRef<{ id: string; character: AssistantCharacter } | null>(null);
  const loads = useRef(0);
  const asking = useRef(0);
  const waiting = useRef(false);
  const current = useRef(exchange);
  current.current = exchange;

  const reload = useCallback(() => {
    const load = ++loads.current;
    assistantService.getMine(true)
      .then((answer) => {
        if (load !== loads.current) return;
        if (!answer.available) {
          setAccess('closed');
          return;
        }
        setMine(answer);
        setAccess('open');
        setRemaining(answer.remaining);
        // Once: what is said from here on is already on the screen.
        if (answer.conversation && !conversation.current) {
          conversation.current = { id: answer.conversation.id, character: answer.conversation.character };
          setEarlier(answer.conversation.turns.map(said));
        }
      })
      .catch(() => {
        if (load === loads.current) setAccess((now) => (now === 'loading' ? 'unreachable' : now));
      });
  }, []);
  useRefreshOnFocus(reload);
  // An answer that arrives after leaving has nobody to read it.
  useEffect(() => () => { loads.current++; asking.current++; }, []);

  /** The exchange on screen becomes part of what was said. */
  const keep = useCallback(() => {
    const done = current.current;
    if (done?.status === 'answered' && done.answer) {
      setEarlier((turns) => (turns.some((turn) => turn.id === done.turnId) ? turns : [...turns, { id: done.turnId!, question: done.question, text: done.answer!.text }]));
    }
  }, []);

  // Another character is another conversation; what was said with the first one stays with them.
  useEffect(() => {
    if (!conversation.current || conversation.current.character === character) return;
    conversation.current = null;
    asking.current++;
    waiting.current = false;
    setEarlier([]);
    setExchange(null);
  }, [character]);

  const ask = useCallback((text: string) => {
    const question = text.trim().slice(0, MAX_QUESTION);
    if (!question || waiting.current) return;
    const last = current.current;
    // Nobody knows whether the first one arrived: the same id brings its answer, if there is one.
    const id = last?.question === question && (last.status === 'offline' || last.status === 'busy') ? last.id : newUuid();
    keep();
    waiting.current = true;
    const turn = ++asking.current;
    setExchange({ id, question, status: 'waiting' });
    const settle = (next: Omit<Exchange, 'id' | 'question'>) => {
      if (turn !== asking.current) return;
      waiting.current = false;
      setExchange({ id, question, ...next });
    };
    assistantService.ask({ character, locale, text: question, conversationId: conversation.current?.id ?? null, clientMessageId: id })
      .then((reply) => {
        if (turn !== asking.current) return;
        switch (reply.status) {
          case 'ok':
            conversation.current = { id: reply.conversationId, character };
            if (reply.remaining !== null) setRemaining(reply.remaining);
            settle({ status: 'answered', turnId: reply.turnId, answer: reply.answer });
            break;
          case 'daily_limit':
            setRemaining(0);
            settle({ status: 'limit', limit: reply.limit });
            break;
          case 'off':
            settle({ status: 'failed' });
            setAccess('closed');
            break;
          default:
            settle({ status: reply.status === 'busy' ? 'busy' : 'failed' });
        }
      })
      .catch(() => settle({ status: 'offline' }));
  }, [character, keep, locale]);

  const reset = useCallback(() => {
    if (waiting.current) return;
    keep();
    setExchange(null);
  }, [keep]);

  return { access, mine, exchange, earlier, remaining, ask, reset, reload };
}
