import { useCallback, useEffect, useRef, useState } from 'react';
import { assistantService } from '@tricigo/api';
import type { AssistantAction, AssistantAnswer, AssistantCharacter, AssistantLocale, MyAssistant } from '@tricigo/types';
import { newUuid } from '@/lib/device';
import { chooseCharacter, loadCharacter, refreshAssistantOpen, useAssistantStore } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { isFinishedTripStatus } from '@/utils/rideActionOutcome';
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

/** For the other screens: null until the server says that La Piquera is open, and during a trip. */
export function useAssistantEntry(): { character: AssistantCharacter | null } | null {
  const userId = useAuthStore((state) => state.user?.id);
  const [character] = useAssistantCharacter(userId);
  const open = useAssistantStore((state) => state.open && state.userId === userId);
  const onTrip = useDriverRideStore((state) => !!state.activeTrip && !isFinishedTripStatus(state.activeTrip.status));
  useRefreshOnFocus(useCallback(() => { if (userId) void refreshAssistantOpen(userId); }, [userId]));
  return open && !onTrip ? { character: character ?? null } : null;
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
  /** What was said before in this conversation, the oldest first. Without a text, the answer was only its button. */
  earlier: Array<{ id: string; question: string; text: string; action: AssistantAction | null }>;
  remaining: number | null;
  ask: (question: string) => void;
  /** Back to the greeting, keeping what was said. */
  reset: () => void;
  reload: () => void;
}

/** Among what was said before there is no button to talk about. */
const asBefore = (id: string, question: string, { text, withoutButton, action }: AssistantAnswer) => ({ id, question, text: withoutButton ?? text, action });

/** For one character: whoever draws it mounts another one for another character (`key`). */
export function useAssistant(character: AssistantCharacter, locale: AssistantLocale): Assistant {
  const [access, setAccess] = useState<Assistant['access']>('loading');
  const [mine, setMine] = useState<Assistant['mine']>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [exchange, setExchange] = useState<Exchange | null>(null);
  const [earlier, setEarlier] = useState<Assistant['earlier']>([]);
  const conversation = useRef<string | null>(null);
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
        // Once: what is said from here on is already on the screen. The last conversation can be with
        // another character, and what that one said is not theirs.
        if (answer.conversation?.character === character && !conversation.current) {
          conversation.current = answer.conversation.id;
          setEarlier(answer.conversation.turns.map((turn) => asBefore(turn.id, turn.question, turn.answer)));
        }
      })
      .catch(() => {
        if (load === loads.current) setAccess((now) => (now === 'loading' ? 'unreachable' : now));
      });
  }, [character]);
  useRefreshOnFocus(reload);
  // An answer that arrives after leaving has nobody to read it.
  useEffect(() => () => { loads.current++; asking.current++; }, []);

  /** The exchange on screen becomes part of what was said. */
  const keep = useCallback(() => {
    const done = current.current;
    if (done?.status === 'answered' && done.answer) {
      const { question, answer } = done;
      const id = done.turnId ?? done.id;
      setEarlier((turns) => (turns.some((turn) => turn.id === id) ? turns : [...turns, asBefore(id, question, answer)]));
    }
  }, []);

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
    /** It would say the same to anybody. What was asked before does not open it again. */
    const close = () => {
      loads.current++;
      setAccess('closed');
    };
    assistantService.ask({ character, locale, text: question, conversationId: conversation.current, clientMessageId: id })
      .then((reply) => {
        if (turn !== asking.current) return;
        switch (reply.status) {
          case 'ok':
            conversation.current = reply.conversationId;
            if (reply.remaining !== null) setRemaining(reply.remaining);
            settle({ status: 'answered', turnId: reply.turnId, answer: reply.answer });
            if (reply.closed) close();
            break;
          case 'daily_limit':
            setRemaining(0);
            settle({ status: 'limit', limit: reply.limit });
            break;
          case 'off':
            settle({ status: 'failed' });
            close();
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
