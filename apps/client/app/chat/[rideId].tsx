import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import {
  View,
  FlatList,
  TextInput,
  Pressable,
  Platform,
  ActivityIndicator,
  Alert,
  ActionSheetIOS,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, router } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { useTranslation } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import { useRideStore } from '@/stores/ride.store';
import { useChatInit, useChatActions } from '@/hooks/useChat';
import { useRideChatStatus } from '@/hooks/useRideChatStatus';
import { chatSenderName } from '@/lib/chatSender';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import type { ChatMessage } from '@tricigo/types';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { IconButton } from '@tricigo/ui/IconButton';
import { QuickReplyBar } from '@tricigo/ui/QuickReplyBar';
import { getQuickRepliesForRole, triggerHaptic, cubaTimeZone, isRideChatOpen } from '@tricigo/utils';
import { colors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import NetInfo from '@react-native-community/netinfo';
import Toast from 'react-native-toast-message';
import { blockService, incidentService, chatService } from '@tricigo/api';
import { ownMessageStatus } from '@/lib/chatMessageStatus';

// The rider's own bubble is the brand orange in both themes, and white reaches only
// 3.33:1 on it: the dark ink of the driver's chat (TG-100, Eduardo 23/12; #1923).
const OWN_BUBBLE_INK = { color: colors.neutral[950] };

export default function ChatScreen() {
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const { t } = useTranslation('rider');
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const user = useAuthStore((s) => s.user);
  const messages = useChatStore((s) => s.messages);
  // Realtime presence: does the driver have THIS chat open right now?
  const driverInChat = useChatStore((s) => s.remotePresent);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const flatListRef = useRef<FlatList<ChatMessage>>(null);

  const remoteTyping = useChatStore((s) => s.remoteTyping);
  const rideWithDriver = useRideStore((s) => s.rideWithDriver);
  const activeRide = useRideStore((s) => s.activeRide);

  // The server only takes messages while the ride is under way (00653) and
  // answers chat_closed after it. Without the status, the composer stayed on
  // after the ride ended and every message vanished a second after sending
  // (QA R6-06). The store has the status of the ride on screen; a chat opened
  // for another ride (from a notification) asks the server while it is open.
  const storeStatus =
    activeRide?.id === rideId ? activeRide.status
      : rideWithDriver?.id === rideId ? rideWithDriver.status
        : null;
  const rideStatus = useRideChatStatus(rideId, storeStatus);
  const chatOpen = rideStatus == null || isRideChatOpen(rideStatus);

  useChatInit(rideId!);
  const { sendMessage, notifyTyping } = useChatActions(rideId!);

  // Track loading state — messages arrive via store
  useEffect(() => {
    const timer = setTimeout(() => setLoading(false), 1500);
    return () => clearTimeout(timer);
  }, []);

  // Clear loading once messages arrive
  useEffect(() => {
    if (messages.length > 0) setLoading(false);
  }, [messages]);

  // Network connectivity monitor
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      setIsOffline(!(state.isConnected ?? true));
    });
    return () => unsubscribe();
  }, []);

  // Opening the chat IS reading it: stamp read_at server-side (00516). That
  // both clears this rider's unread badge and turns the driver's bubbles
  // double-checked. Re-runs as messages arrive so a conversation read live
  // does not leave the last line unread.
  //
  // Replaces the old AsyncStorage "last read" timestamp, which was local to
  // one device and invisible to the other party.
  useEffect(() => {
    if (!rideId) return;
    chatService.markRead(rideId).catch(() => { /* best-effort */ });
  }, [rideId, messages.length]);

  // A notification may open another ride while its first status read is pending.
  const quickReplies = getQuickRepliesForRole('rider', rideStatus)
    .filter(qr => rideStatus != null || !qr.beforePickup)
    .map(qr => ({
      key: qr.key,
      icon: qr.icon,
      message: qr.message,
      label: t(`chat.quick_${qr.key}` as any, { defaultValue: qr.message }),
    }));

  // Ignore taps retained by a bar that has been replaced or unmounted.
  const activeBar = useRef<typeof quickReplies | null>(null);
  useLayoutEffect(() => {
    activeBar.current = chatOpen && rideId ? quickReplies : null;
    return () => { activeBar.current = null; };
  }, [chatOpen, rideId, quickReplies]);

  function sendQuickReply(_label: string, key: string) {
    if (activeBar.current !== quickReplies) return;
    const reply = quickReplies.find(qr => qr.key === key);
    // TG-158: use the Spanish message, never the translated label or a raw key.
    if (reply) return sendMessage(reply.message);
  }

  const handleSend = async () => {
    if (!text.trim()) return;
    const msg = text;
    setText('');
    // UX: a light haptic confirms the message left the keyboard — the
    // send button loses focus + the text field clears anyway, but the
    // tactile tap closes the action loop on the rider's finger.
    triggerHaptic('light');
    await sendMessage(msg);
  };

  const renderMessage = ({ item }: { item: ChatMessage }) => {
    const isOwn = item.sender_id === user?.id;
    // Delivery state, own messages only — the rider has no use for a mark on
    // a line the driver wrote. A message still on the phone (sending, or in
    // the offline queue) showed the "sent" check (TG-113).
    const delivery = isOwn ? ownMessageStatus(item as { read_at?: string | null; _pending?: boolean }) : null;
    const deliveryLabel =
      delivery === 'queued'
        ? t('chat.message_queued', { defaultValue: 'En cola' })
        : delivery === 'read'
          ? t('chat.message_read', { defaultValue: 'Leído' })
          : t('chat.message_sent', { defaultValue: 'Enviado' });
    return (
      <View
        className={`mb-2 max-w-[80%] ${isOwn ? 'self-end' : 'self-start'}`}
        accessible={true}
        // The row is one accessible element, so a screen reader reads this
        // label and none of the children: the state goes here, not on the icon.
        accessibilityLabel={
          isOwn
            ? `${t('a11y.message_from_you', { ns: 'common', message: item.body })}. ${deliveryLabel}`
            : t('a11y.message_from_other', {
                ns: 'common',
                sender: chatSenderName(rideWithDriver?.driver_name, t('chat.sender_driver', { defaultValue: 'El conductor' })),
                message: item.body,
              })
        }
      >
        <View
          className={`px-4 py-2 rounded-2xl ${
            isOwn ? 'bg-primary-500 rounded-br-sm' : 'bg-neutral-200 dark:bg-neutral-800 rounded-bl-sm'
          }`}
        >
          <Text
            variant="body"
            style={isOwn ? OWN_BUBBLE_INK : undefined}
          >
            {item.body}
          </Text>
        </View>
        <View className={`flex-row items-center mt-1 ${isOwn ? 'self-end' : 'self-start'}`}>
          <Text variant="caption" color="secondary">
            {new Date(item.created_at).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: cubaTimeZone(item.created_at),
            })}
          </Text>
          {/* Clock = still on the phone, single check = on the server, double
              = the driver opened the chat (read_at, 00516). Parity with the
              driver's ChatBubble. */}
          {delivery && (
            <Ionicons
              name={delivery === 'queued' ? 'time-outline' : delivery === 'read' ? 'checkmark-done' : 'checkmark'}
              size={13}
              color={delivery === 'read' ? colors.primary[500] : colors.neutral[400]}
              style={{ marginLeft: 4 }}
            />
          )}
        </View>
      </View>
    );
  };

  // ── Safety: block / report the driver from the chat (Apple Guideline 1.2) ──
  // The chat is user-generated content, so block + report must be reachable in
  // context (not only post-ride). Reuses existing, already-deployed services.
  const driverUserId = rideWithDriver?.driver_user_id ?? null;

  const confirmBlock = (targetId: string) => {
    Alert.alert(
      t('chat.block_confirm_title', { defaultValue: '¿Bloquear conductor?' }),
      t('chat.block_confirm_msg', { defaultValue: 'No volverás a emparejarte con este conductor y no podrán chatear.' }),
      [
        { text: t('chat.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('chat.block_action', { defaultValue: 'Bloquear' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await blockService.blockUser(targetId);
              triggerHaptic('success');
              Toast.show({ type: 'success', text1: t('chat.blocked_ok', { defaultValue: 'Conductor bloqueado' }) });
              router.back();
            } catch {
              Toast.show({ type: 'error', text1: t('chat.action_failed', { defaultValue: 'No se pudo completar. Prueba de nuevo.' }) });
            }
          },
        },
      ],
    );
  };

  const confirmReport = (targetId: string) => {
    Alert.alert(
      t('chat.report_confirm_title', { defaultValue: '¿Reportar conductor?' }),
      t('chat.report_confirm_msg', { defaultValue: 'Enviaremos este viaje a nuestro equipo de seguridad para que lo revise.' }),
      [
        { text: t('chat.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('chat.report_action', { defaultValue: 'Reportar' }),
          onPress: async () => {
            try {
              if (user?.id && rideId) {
                // Shared with the web's chat and ride detail (TG-18).
                await incidentService.reportRideDriver({
                  rideId,
                  reporterId: user.id,
                  driverUserId: targetId,
                  origin: 'chat',
                });
              }
              triggerHaptic('success');
              Toast.show({ type: 'success', text1: t('chat.report_ok', { defaultValue: 'Reporte enviado' }) });
            } catch {
              Toast.show({ type: 'error', text1: t('chat.action_failed', { defaultValue: 'No se pudo completar. Prueba de nuevo.' }) });
            }
          },
        },
      ],
    );
  };

  const openSafetyMenu = () => {
    if (!driverUserId) return;
    const blockLabel = t('chat.block_user', { defaultValue: 'Bloquear conductor' });
    const reportLabel = t('chat.report_user', { defaultValue: 'Reportar conductor' });
    const cancelLabel = t('chat.cancel', { defaultValue: 'Cancelar' });
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [cancelLabel, blockLabel, reportLabel], cancelButtonIndex: 0, destructiveButtonIndex: 1 },
        (i) => {
          if (i === 1) confirmBlock(driverUserId);
          else if (i === 2) confirmReport(driverUserId);
        },
      );
    } else {
      Alert.alert(t('chat.safety_menu_title', { defaultValue: 'Seguridad' }), undefined, [
        { text: blockLabel, style: 'destructive', onPress: () => confirmBlock(driverUserId) },
        { text: reportLabel, onPress: () => confirmReport(driverUserId) },
        { text: cancelLabel, style: 'cancel' },
      ]);
    }
  };

  return (
    <Screen bg="cuban">
      {/* Not KeyboardAvoidingView: on Android with edge-to-edge it left the
           input and Send under the keyboard (QA R2-07). */}
      <KeyboardAwareView>
        {/* Header — UX: a generic "Chat del conductor" gave no context for
             who the rider is actually talking to. If we have the driver's
             name + plate (we always do during an active ride) show them
             so the rider has instant certainty they're messaging the
             right person. Falls back to the generic label pre-match. */}
        <View className="px-4 py-3 border-b border-neutral-100 dark:border-neutral-800">
          <ScreenHeader
            // `string.split()[0]` is typed `string | undefined` under
            // noUncheckedIndexedAccess. It's unreachable in practice
            // (a non-empty source string always yields at least one
            // segment) but we still have to satisfy the prop type.
            title={(rideWithDriver?.driver_name?.split(' ')[0]) || t('chat.chat_driver')}
            subtitle={
              rideWithDriver?.vehicle_plate || rideWithDriver?.vehicle_make
                ? [
                    rideWithDriver.vehicle_make,
                    rideWithDriver.vehicle_model,
                    rideWithDriver.vehicle_plate ? `· ${rideWithDriver.vehicle_plate}` : null,
                  ].filter(Boolean).join(' ')
                : undefined
            }
            onBack={() => router.back()}
            className="mb-0"
            rightAction={
              driverUserId ? (
                <Pressable
                  onPress={openSafetyMenu}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.safety_menu_title', { defaultValue: 'Seguridad' })}
                  className="w-10 h-10 rounded-full items-center justify-center bg-neutral-100 dark:bg-neutral-800 active:bg-neutral-200 dark:active:bg-neutral-700"
                >
                  <Ionicons name="ellipsis-vertical" size={20} color={colors.neutral[500]} />
                </Pressable>
              ) : undefined
            }
          />
        </View>

        {/* Presence — shown only while the driver actually has this chat open.
             Says what Realtime presence can prove and nothing more; absent, it
             renders nothing rather than guessing. */}
        {driverInChat && (
          <View className="px-4 py-1 bg-green-50 dark:bg-green-900/20">
            <Text variant="caption" className="text-center text-green-700 dark:text-green-400">
              {t('chat.in_chat', { defaultValue: 'El conductor está en el chat' })}
            </Text>
          </View>
        )}

        {/* Offline banner. The previous copy told the rider to retry manually,
             on the belief that nothing was buffered — but BUG-243 added an
             auto-draining queue to this very screen's hook, and its own toast
             already promises "se enviará cuando vuelva la conexión". The banner
             and the toast contradicted each other two lines apart. The queue is
             real, so the banner now says so. */}
        {isOffline && (
          <View className="bg-red-500 px-4 py-2">
            <Text variant="caption" color="inverse" className="text-center">
              {t('chat.offline_banner', { defaultValue: 'Sin conexión. Tus mensajes se enviarán solos al reconectar.' })}
            </Text>
          </View>
        )}

        {/* Messages */}
        {loading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator size="large" color={colors.brand.orange} />
          </View>
        ) : error ? (
          <ErrorState
            title={t('chat.error_title', { defaultValue: 'Error al cargar mensajes' })}
            description={error}
            onRetry={() => {
              setError(null);
              setLoading(true);
              setTimeout(() => setLoading(false), 1500);
            }}
            retryLabel={t('common.retry', { defaultValue: 'Reintentar' })}
          />
        ) : (
        <FlatList
          ref={flatListRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessage}
          accessibilityLiveRegion="polite"
          contentContainerStyle={{ padding: 16, flexGrow: 1, justifyContent: 'flex-end' }}
          ListEmptyComponent={
            /* BUG-240: redesigned empty state. Was flat text floating in a
               huge gap. Now: centered icon + compact text + visual hint
               toward the quick-reply bar below. Reads warmer and gives
               clear affordance ("tap a chip to start"). */
            <View className="flex-1 items-center justify-center px-8">
              <View style={{
                width: 64,
                height: 64,
                borderRadius: 32,
                backgroundColor: 'rgba(255,77,0,0.10)',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 16,
              }}>
                <Ionicons name="chatbubble-ellipses-outline" size={28} color="#FF4D00" />
              </View>
              <Text variant="h4" color="primary" className="text-center mb-1">
                {t('chat.no_messages_title', { defaultValue: 'Empieza la conversación' })}
              </Text>
              <Text variant="caption" color="tertiary" className="text-center">
                {t('chat.no_messages_hint', { defaultValue: 'Toca una respuesta rápida o escribe abajo' })}
              </Text>
            </View>
          }
          onContentSizeChange={() =>
            flatListRef.current?.scrollToEnd({ animated: true })
          }
        />
        )}

        {/* Typing indicator */}
        {remoteTyping && (
          <View className="px-4 py-1">
            <Text variant="caption" color="secondary">
              {t('chat.typing', { defaultValue: 'El conductor está escribiendo...' })}
            </Text>
          </View>
        )}

        {!chatOpen ? (
          <View className="px-4 py-3 border-t border-neutral-100 dark:border-neutral-800">
            <Text variant="bodySmall" color="secondary" className="text-center">
              {t('chat.closed', { defaultValue: 'El chat se cerró al terminar el viaje.' })}
            </Text>
          </View>
        ) : (
        <>
        {/* Quick replies */}
        <QuickReplyBar
          replies={quickReplies}
          onPress={sendQuickReply}
          variant="light"
        />

        {/* Input bar */}
        <View className="px-4 py-2 border-t border-neutral-100 dark:border-neutral-800">
          <View className="flex-row items-center">
            <TextInput
              value={text}
              onChangeText={(v) => { setText(v); notifyTyping(); }}
              placeholder={t('chat.placeholder')}
              accessibilityLabel={t('chat.placeholder')}
              className="flex-1 rounded-full px-4 py-2 text-base"
              style={isDark
                ? { backgroundColor: colors.neutral[800], color: colors.neutral[100] }
                : { backgroundColor: colors.neutral[100], color: colors.neutral[900] }}
              // 6.8:1 on the light field and 6:1 on the dark one; neutral 400 read at 2.2:1 on the light.
              placeholderTextColor={isDark ? colors.neutral[400] : colors.neutral[600]}
              multiline
              maxLength={500}
            />
            <IconButton
              icon="send"
              variant={text.trim() ? 'primary' : 'secondary'}
              size="md"
              onPress={handleSend}
              disabled={!text.trim()}
              className="ml-2"
              label={t('chat.send', { defaultValue: 'Enviar' })}
            />
          </View>
          {/* UX: no counter by default avoids noise, but drivers writing
               a longer explanation hit the cap silently and wondered why
               typing stopped registering. Surface the counter only in
               the last ~20% of the limit so short messages stay clean. */}
          {text.length >= 400 && (
            <Text
              variant="caption"
              color={text.length >= 490 ? 'error' : 'tertiary'}
              className="text-right mt-1 mr-2"
            >
              {text.length}/500
            </Text>
          )}
        </View>
        </>
        )}
      </KeyboardAwareView>
    </Screen>
  );
}
