import { useEffect, useCallback, useRef, useState } from 'react';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import { AppError, chatService } from '@tricigo/api';
import { pendingChatBubble, readErrorKey, settlePendingBubble, withPendingBubbles } from '@tricigo/utils';
import type { ChatMessage } from '@tricigo/types';
import { chatQueue } from '@/lib/chatOutbox';
import { useChatStore } from '@/stores/chat.store';
import { useAuthStore } from '@/stores/auth.store';

const TYPING_TIMEOUT_MS = 3000;
const TYPING_DEBOUNCE_MS = 2000;

/** What is known of the messages the chat already had. */
export interface ChatHistory {
  /** `read` from the first time the server answered: only then is an empty chat empty. */
  state: 'loading' | 'read' | 'failed';
  /** Why it could not be read, as a translation key. */
  error: string | null;
  retry: () => void;
}

export function useChatInit(rideId: string): ChatHistory {
  const setMessages = useChatStore((s) => s.setMessages);
  const addMessage = useChatStore((s) => s.addMessage);
  const setRemoteTyping = useChatStore((s) => s.setRemoteTyping);
  const setRemotePresent = useChatStore((s) => s.setRemotePresent);
  const reset = useChatStore((s) => s.reset);
  const userId = useAuthStore((s) => s.user?.id);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [history, setHistory] = useState<Omit<ChatHistory, 'retry'>>({ state: 'loading', error: null });
  const readRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let msgChannel: ReturnType<typeof chatService.subscribeToMessages> | null = null;
    let typingChannel: ReturnType<typeof chatService.subscribeToTyping> | null = null;

    // Every message id this mount has already handled. It is not read from the
    // store, which caps at MAX_MESSAGES (200): past that length every poll
    // re-added the trimmed messages at the end.
    const seenIds = new Set<string>();
    let closed = false;
    // What the channel brought before the chat was read once (null from then
    // on): that read replaces the list, and may not have them yet.
    let early: ChatMessage[] | null = [];
    setHistory({ state: 'loading', error: null });

    // Before the first read, so no message is lost in between.
    msgChannel = chatService.subscribeToMessages(rideId, (msg) => {
      if (seenIds.has(msg.id)) return;
      seenIds.add(msg.id);
      early?.push(msg);
      addMessage(msg);
    });

    const read = async () => {
      try {
        const msgs = await chatService.getMessages(rideId);
        if (closed) return;
        if (!early) {
          for (const msg of msgs) {
            if (seenIds.has(msg.id)) continue;
            seenIds.add(msg.id);
            addMessage(msg);
          }
          return;
        }
        const missing = early.filter((msg) => !msgs.some((m) => m.id === msg.id));
        early = null;
        msgs.forEach((m) => seenIds.add(m.id));
        setMessages(withPendingBubbles(msgs, useChatStore.getState().messages, rideId, userId));
        missing.forEach((m) => addMessage(m));
        setHistory({ state: 'read', error: null });
      } catch (err) {
        // Once it was read, the next poll brings what this one could not.
        if (closed || !early) return;
        const error = readErrorKey(err, 'driver/chat');
        setHistory({ state: 'failed', error });
      }
    };
    readRef.current = read;
    void read();

    // Typing AND presence share this one channel on purpose — a third channel
    // per open chat is the connection pressure BUG-277 was about.
    if (userId) {
      typingChannel = chatService.subscribeToTyping(
        rideId,
        userId,
        () => {
          setRemoteTyping(true);
          // Auto-clear after timeout
          if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
          typingTimeoutRef.current = setTimeout(() => {
            setRemoteTyping(false);
          }, TYPING_TIMEOUT_MS);
        },
        setRemotePresent,
      );
    }

    // BUG-242: the realtime channel dies in silence on Cuban networks. Reading
    // again every 8 s brings what it missed, and the chat that could not be read.
    const pollInterval = setInterval(() => { void read(); }, 8_000);

    return () => {
      closed = true;
      msgChannel?.unsubscribe();
      typingChannel?.unsubscribe();
      clearInterval(pollInterval);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      reset();
    };
  }, [rideId, userId]);

  const retry = useCallback(() => {
    setHistory({ state: 'loading', error: null });
    void readRef.current();
  }, []);
  return { ...history, retry };
}

export function useChatActions(rideId: string) {
  const user = useAuthStore((s) => s.user);
  const addMessage = useChatStore((s) => s.addMessage);
  const lastTypingRef = useRef(0);

  const sendMessage = useCallback(
    async (body: string) => {
      if (!user || !body.trim()) return;
      const item = {
        localId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        rideId,
        senderId: user.id,
        body: body.trim(),
        queuedAt: Date.now(),
      };
      // The bubble first, with its clock. The queue saves the message on the
      // phone and sends it; what happened comes back through the watcher below.
      addMessage(pendingChatBubble(item));
      if ((await chatQueue.send(item)) !== 'waiting') return;
      Toast.show({
        type: 'info',
        text1: i18next.t('driver:chat.queued', { defaultValue: 'Mensaje en cola' }),
        text2: i18next.t('driver:chat.queued_hint', { defaultValue: 'Se enviará cuando vuelva la conexión' }),
      });
    },
    [rideId, user, addMessage],
  );

  // The chat only looks at the queue: hooks/useChatOutbox sends it from any screen (TG-471).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const { setMessages } = useChatStore.getState();
    const shown = () => useChatStore.getState().messages;
    return chatQueue.watch(rideId, userId, {
      onPending: (items) => items.forEach((item) => addMessage(pendingChatBubble(item))),
      onSent: (item, message) => setMessages(settlePendingBubble(shown(), item.localId, message)),
      // The ride's chat closed, or the message is too long: the same answer on every try.
      onRejected: (item, reason) => {
        setMessages(shown().filter((m) => m.id !== item.localId));
        Toast.show({ type: 'error', text1: reason instanceof AppError ? reason.message : i18next.t('common:errors.generic') });
      },
    });
  }, [addMessage, rideId, userId]);

  /** Call on every keystroke — internally debounces broadcasts */
  const notifyTyping = useCallback(() => {
    if (!user) return;
    const now = Date.now();
    if (now - lastTypingRef.current < TYPING_DEBOUNCE_MS) return;
    lastTypingRef.current = now;
    chatService.broadcastTyping(rideId, user.id);
  }, [rideId, user]);

  return { sendMessage, notifyTyping };
}
