import { useCallback, useEffect, useRef, useState } from 'react';
import type { AssistantAction, AssistantAnswer, AssistantReply, AssistantTurn } from '@tricigo/types';

/** The most a question can be; the function refuses a longer one. */
export const MAX_ASSISTANT_QUESTION = 500;

export interface AssistantExchange<Action = AssistantAction> {
  /** The id of the question: sending it again with the same id does not ask twice. */
  id: string;
  question: string;
  status: 'waiting' | 'answered' | 'offline' | 'busy' | 'failed' | 'limit';
  turnId?: string;
  answer?: AssistantAnswer<Action>;
  limit?: number;
}

type Available<Action> = { available: true; remaining: number; conversation?: { id: string; turns: AssistantTurn<Action>[] } | null };

export interface AssistantChat<Mine, Action = AssistantAction> {
  /** unreachable: it could not be asked. The question can be written anyway. */
  access: 'loading' | 'open' | 'closed' | 'unreachable';
  mine: Mine | null;
  exchange: AssistantExchange<Action> | null;
  /** What was said before in this conversation, the oldest first. Without a text, the answer was only its button. */
  earlier: Array<{ id: string; question: string; text: string; action: Action | null }>;
  remaining: number | null;
  ask: (question: string) => void;
  /** Back to the beginning, keeping what was said. */
  reset: () => void;
  reload: () => void;
}

/** Among what was said before there is no button to talk about. */
const asBefore = <Action>(id: string, question: string, { text, withoutButton, action }: AssistantAnswer<Action>) => ({ id, question, text: withoutButton ?? text, action });

/**
 * One conversation with the assistant (TG-38), for the two apps: who asks, and the races between an
 * answer, another question and leaving. The screen calls `reload` each time it gets the focus.
 */
export function useAssistantChat<Mine extends Available<Action>, Action = AssistantAction>(options: {
  load: () => Promise<Mine | { available: false }>;
  send: (question: { text: string; conversationId: string | null; clientMessageId: string }) => Promise<AssistantReply<Action>>;
  newId: () => string;
  /** Whether the last conversation goes on here: it can be with another character. */
  continues?: (mine: Mine) => boolean;
}): AssistantChat<Mine, Action> {
  const latest = useRef(options);
  latest.current = options;
  const [access, setAccess] = useState<AssistantChat<Mine>['access']>('loading');
  const [mine, setMine] = useState<Mine | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [exchange, setExchange] = useState<AssistantExchange<Action> | null>(null);
  const [earlier, setEarlier] = useState<AssistantChat<Mine, Action>['earlier']>([]);
  const conversation = useRef<string | null>(null);
  const loads = useRef(0);
  const asking = useRef(0);
  const waiting = useRef(false);
  const current = useRef(exchange);
  current.current = exchange;

  const reload = useCallback(() => {
    const load = ++loads.current;
    latest.current.load()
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
        if (answer.conversation && !conversation.current && (latest.current.continues?.(answer) ?? true)) {
          conversation.current = answer.conversation.id;
          setEarlier(answer.conversation.turns.map((turn) => asBefore(turn.id, turn.question, turn.answer)));
        }
      })
      .catch(() => {
        if (load === loads.current) setAccess((now) => (now === 'loading' ? 'unreachable' : now));
      });
  }, []);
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
    const question = text.trim().slice(0, MAX_ASSISTANT_QUESTION);
    if (!question || waiting.current) return;
    const last = current.current;
    // Nobody knows whether the first one arrived: the same id brings its answer, if there is one.
    const id = last?.question === question && (last.status === 'offline' || last.status === 'busy') ? last.id : latest.current.newId();
    keep();
    waiting.current = true;
    const turn = ++asking.current;
    setExchange({ id, question, status: 'waiting' });
    const settle = (next: Omit<AssistantExchange<Action>, 'id' | 'question'>) => {
      if (turn !== asking.current) return;
      waiting.current = false;
      setExchange({ id, question, ...next });
    };
    /** It would say the same to anybody. What was asked before does not open it again. */
    const close = () => {
      loads.current++;
      setAccess('closed');
    };
    latest.current.send({ text: question, conversationId: conversation.current, clientMessageId: id })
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
  }, [keep]);

  const reset = useCallback(() => {
    if (waiting.current) return;
    keep();
    setExchange(null);
  }, [keep]);

  return { access, mine, exchange, earlier, remaining, ask, reset, reload };
}
