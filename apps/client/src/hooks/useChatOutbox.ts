import { useEffect } from 'react';
import { AppState } from 'react-native';
import { router } from 'expo-router';
import i18next from 'i18next';
import Toast from 'react-native-toast-message';
import NetInfo from '@react-native-community/netinfo';
import { AppError, type QueuedChatMessage } from '@tricigo/api';
import { chatQueue } from '@/lib/chatOutbox';
import { isOnlineFromNetInfo } from '@/lib/connectivity';
import { useAuthStore } from '@/stores/auth.store';

// Not sent and not said yet to have been seen: a second notice counts the first ones.
let unseen: QueuedChatMessage[] = [];

/** A message the server will never take, with its chat closed: say it, and lead there. */
function tellNotSent(item: QueuedChatMessage, reason: unknown): void {
  unseen = [...unseen, item];
  const closed = reason instanceof AppError && reason.code === 'CHAT_CLOSED';
  Toast.show({
    type: 'error',
    text1: unseen.length === 1
      ? i18next.t('rider:chat.not_sent', { message: item.body, defaultValue: 'No se envió: «{{message}}»' })
      : i18next.t('rider:chat.not_sent_count', { count: unseen.length, defaultValue: 'No se enviaron {{count}} mensajes' }),
    text2: closed
      ? i18next.t('rider:chat.not_sent_closed', { defaultValue: 'El chat ya se cerró. Toca para verlo.' })
      : i18next.t('rider:chat.not_sent_open', { defaultValue: 'Toca para abrir el chat.' }),
    // It can come while the phone is in a pocket: it waits for the person.
    autoHide: false,
    onHide: () => { unseen = []; },
    onPress: () => { Toast.hide(); router.push(`/chat/${item.rideId}`); },
  });
}

/**
 * Sends the chat messages written without a connection from any screen: when the
 * app starts with a session, when the connection returns and when the app comes
 * back to the front (TG-471). Mounted once, in AppProviders.
 */
export function useChatOutbox(): void {
  const userId = useAuthStore((s) => s.user?.id);

  useEffect(() => {
    if (!userId) return;
    let online = true;
    const stop = chatQueue.start(userId);
    const stopNetwork = NetInfo.addEventListener((state) => {
      // A check that is still running (null) says nothing new. Read as online, every
      // check NetInfo makes while offline would send the messages again.
      if (state.isConnected && state.isInternetReachable === null) return;
      const was = online;
      online = isOnlineFromNetInfo(state);
      if (online && !was) void chatQueue.drain();
    });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active' && online) void chatQueue.drain();
    });
    const stopObserving = chatQueue.observe((item, message, reason) => {
      // With its chat open, the chat says it. Never quote another account's message.
      if (!message && item.senderId === userId && !chatQueue.isWatched(item.rideId)) tellNotSent(item, reason);
    });
    return () => {
      stop();
      stopNetwork();
      foreground.remove();
      stopObserving();
      // It quotes this account's message: the next one on this phone must not read it.
      if (unseen.length) Toast.hide();
      unseen = [];
    };
  }, [userId]);
}
