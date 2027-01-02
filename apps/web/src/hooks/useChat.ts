'use client';

/**
 * Web parity of `apps/client/src/hooks/useChat.ts`.
 *
 * Wraps `chatService` from @tricigo/api (which already targets the
 * correct `ride_messages` table — the previous web chat page was
 * pointing at a non-existent `chat_messages` table) and adds the same
 * three robustness layers the mobile chat has:
 *
 *   1. **Polling fallback** (every 8s). Cuban networks drop Supabase
 *      realtime channels frequently (CHANNEL_ERROR loop). Without this,
 *      the receiver sees nothing until reload.
 *   2. **Offline outgoing queue** (localStorage). When the user types
 *      while offline (or while the server is unreachable), the message
 *      is queued + the bubble shows as "pendiente". components/ChatOutbox
 *      sends it from any page (TG-471); this hook only watches the queue.
 *   3. **Typing indicators** (broadcast, debounced 2s send / 3s clear).
 *
 * Adapter notes:
 *   - AsyncStorage in mobile → localStorage here.
 *   - NetInfo in mobile → `navigator.onLine` + `window.online` event.
 *   - Toast in mobile → caller decides (we surface a `pendingCount`).
 */
import { useEffect, useCallback, useRef, useState } from 'react';
import { AppError, chatService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import type { ChatMessage } from '@tricigo/types';
import { addChatMessage, pendingChatBubble, settlePendingBubble, withPendingBubbles } from '@tricigo/utils';
import { chatQueue } from '@/lib/chatOutbox';

const TYPING_TIMEOUT_MS = 3000;
const TYPING_DEBOUNCE_MS = 2000;
const POLL_INTERVAL_MS = 8000;

/** Optimistic UI marker — added to ChatMessage shape on the wire only. */
export type ChatMessageUI = ChatMessage & {
  _pending?: boolean;
  _failed?: boolean;
};

export interface UseChatResult {
  messages: ChatMessageUI[];
  loading: boolean;
  remoteTyping: boolean;
  /** Does the other party currently have this chat open? Realtime presence —
   *  narrower than "is online", which is all it can honestly report. */
  remotePresent: boolean;
  sendMessage: (body: string) => Promise<void>;
  notifyTyping: () => void;
  /** Why the last message was not sent and will not be retried (the ride's
   *  chat closed, or it was too long); null otherwise. */
  sendError: string | null;
}

export function useChat(rideId: string | undefined, userId: string | null): UseChatResult {
  const { t } = useTranslation('web');
  const [messages, setMessages] = useState<ChatMessageUI[]>([]);
  const [loading, setLoading] = useState(true);
  const [remoteTyping, setRemoteTyping] = useState(false);
  const [remotePresent, setRemotePresent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const messagesRef = useRef<ChatMessageUI[]>([]);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingRef = useRef(0);

  // Keep ref in sync so callbacks read the latest snapshot without
  // re-binding on every state change.
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // ── Initial fetch + realtime subscribe + polling fallback ──
  useEffect(() => {
    if (!rideId || !userId) return;
    let cancelled = false;
    let msgChannel: ReturnType<typeof chatService.subscribeToMessages> | null = null;
    let typingChannel: ReturnType<typeof chatService.subscribeToTyping> | null = null;

    chatService
      .getMessages(rideId)
      .then((rows) => {
        if (cancelled) return;
        setMessages((shown) => withPendingBubbles<ChatMessageUI>(rows, shown, rideId, userId));
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    msgChannel = chatService.subscribeToMessages(rideId, (msg) => {
      // Dedup by id and by key: the poll, or the sender's own bubble, may
      // already show it.
      setMessages((prev) => addChatMessage(prev, msg));
    });

    // Typing AND presence ride this one channel — a second channel per open
    // chat buys nothing that an already-subscribed one cannot report.
    typingChannel = chatService.subscribeToTyping(
      rideId,
      userId,
      () => {
        setRemoteTyping(true);
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => setRemoteTyping(false), TYPING_TIMEOUT_MS);
      },
      setRemotePresent,
    );

    // Polling fallback every 8s in case realtime drops silently.
    const pollInterval = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const fresh = await chatService.getMessages(rideId);
        const existingIds = new Set(messagesRef.current.map((m) => m.id));
        const newMessages = fresh.filter((m) => !existingIds.has(m.id));
        if (newMessages.length > 0) {
          setMessages((prev) => newMessages.reduce(addChatMessage, prev));
        }
      } catch {
        /* network error — next interval will retry */
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      msgChannel?.unsubscribe();
      typingChannel?.unsubscribe();
      window.clearInterval(pollInterval);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, [rideId, userId]);

  // ── What waits on this browser for this ride, and what became of it ──
  useEffect(() => {
    if (!rideId || !userId) return;
    return chatQueue.watch(rideId, userId, {
      onPending: (items) => setMessages((prev) => items.map(pendingChatBubble).reduce<ChatMessageUI[]>(addChatMessage, prev)),
      onSent: (item, message) => setMessages((prev) => settlePendingBubble<ChatMessageUI>(prev, item.localId, message)),
      // The server gives the same answer on every retry: drop the bubble, say why.
      onRejected: (item, reason) => {
        setMessages((prev) => prev.filter((m) => m.id !== item.localId));
        setSendError(reason instanceof AppError ? reason.message : t('chat.send_failed', { defaultValue: 'No se pudo enviar el mensaje.' }));
      },
    });
  }, [rideId, userId, t]);

  // ── Send: the bubble first, then the queue saves it here and sends it ──
  const sendMessage = useCallback(async (body: string) => {
    if (!rideId || !userId || !body.trim()) return;
    const item = {
      localId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      rideId,
      senderId: userId,
      body: body.trim(),
      queuedAt: Date.now(),
    };
    setSendError(null);
    setMessages((prev) => [...prev, pendingChatBubble(item)]);
    await chatQueue.send(item);
  }, [rideId, userId]);

  // ── Typing broadcast (debounced 2s) ──
  const notifyTyping = useCallback(() => {
    if (!rideId || !userId) return;
    const now = Date.now();
    if (now - lastTypingRef.current < TYPING_DEBOUNCE_MS) return;
    lastTypingRef.current = now;
    chatService.broadcastTyping(rideId, userId);
  }, [rideId, userId]);

  return { messages, loading, remoteTyping, remotePresent, sendMessage, notifyTyping, sendError };
}
