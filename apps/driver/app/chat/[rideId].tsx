import React, { useRef, useMemo, useEffect, useState } from 'react';
import {
  View,
  FlatList,
  Pressable,
  Image,
  Platform,
  Alert,
  ActionSheetIOS,
} from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { rideService, blockService, incidentService, chatService } from '@tricigo/api';
import { getQuickRepliesForRole, cubaTimeZone } from '@tricigo/utils';
import Toast from 'react-native-toast-message';
import { useAuthStore } from '@/stores/auth.store';
import { useChatStore } from '@/stores/chat.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useChatInit, useChatActions } from '@/hooks/useChat';
import type { ChatMessage, RideWithRider } from '@tricigo/types';
import { ChatBubble } from '@/components/chat/ChatBubble';
import { ChatInput } from '@/components/chat/ChatInput';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { TypingIndicator } from '@/components/chat/TypingIndicator';

/** Group messages by calendar date for date separator rendering. */
function getDateLabel(dateStr: string): { key: string; isToday: boolean; isYesterday: boolean; dateString: string } {
  const date = new Date(dateStr);
  const now = new Date();

  const stripTime = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayMs = 86_400_000;

  const today = stripTime(now);
  const target = stripTime(date);

  const isToday = target === today;
  const isYesterday = target === today - dayMs;
  const dateString = date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

  return { key: `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`, isToday, isYesterday, dateString };
}

interface RiderInfo { name: string; avatarUrl: string | null; userId: string | null }

/** The rider this signed-in account already loaded for the ride; never another account's. */
function knownRider(rideId: string | undefined, viewerId: string | undefined): RiderInfo | null {
  const rider = rideId && viewerId ? rideService.getKnownRider(rideId, viewerId) : null;
  return rider && { name: rider.rider_name, avatarUrl: rider.rider_avatar_url, userId: rider.customer_id };
}

export default function ChatScreen() {
  const { rideId } = useLocalSearchParams<{ rideId: string }>();
  const { t } = useTranslation('driver');
  const user = useAuthStore((s) => s.user);
  const messages = useChatStore((s) => s.messages);
  const remoteTyping = useChatStore((s) => s.remoteTyping);
  // Realtime presence on the chat channel: does the rider have THIS chat open?
  const riderInChat = useChatStore((s) => s.remotePresent);
  const flatListRef = useRef<FlatList<any>>(null);

  useChatInit(rideId!);
  const { sendMessage, notifyTyping } = useChatActions(rideId!);

  const userId = user?.id;

  // Opening the chat IS reading it: stamp read_at so the rider's bubbles turn
  // double-checked and this driver's unread badge clears.
  useEffect(() => {
    if (!rideId) return;
    chatService.markRead(rideId).catch(() => { /* best-effort */ });
  }, [rideId, messages.length]);

  // The status of this chat's ride when it is the active trip (the trip poller
  // keeps it current): after the pickup "Estoy llegando" and "Estoy en la
  // puerta" make no sense (QA R8-08). Another ride's chat keeps every reply.
  const rideStatus = useDriverRideStore((s) => (s.activeTrip?.id === rideId ? s.activeTrip.status : null));

  const driverQuickReplies = useMemo(
    () => getQuickRepliesForRole('driver', rideStatus).map((qr) => ({
      id: qr.key,
      text: t(`chat.quick_${qr.key}` as never, { defaultValue: qr.key }),
    })),
    [t, rideStatus],
  );

  /** Build a flat list of items that includes date separators interleaved with messages. */
  type ListItem =
    | { type: 'date'; key: string; isToday: boolean; isYesterday: boolean; dateString: string }
    | { type: 'message'; data: ChatMessage };

  const listItems: ListItem[] = useMemo(() => {
    const items: ListItem[] = [];
    let lastDateKey = '';

    for (const msg of messages) {
      const label = getDateLabel(msg.created_at);
      if (label.key !== lastDateKey) {
        items.push({ type: 'date', ...label });
        lastDateKey = label.key;
      }
      items.push({ type: 'message', data: msg });
    }

    return items;
  }, [messages]);

  const handleSend = async (text: string) => {
    if (!text.trim()) return;
    await sendMessage(text);
  };

  const renderItem = ({ item }: { item: ListItem }) => {
    if (item.type === 'date') {
      return (
        <View style={{ alignItems: 'center', marginVertical: 12 }}>
          <Text
            style={{
              fontSize: 12,
              color: '#9CA3AF',
              fontFamily: 'Inter',
              backgroundColor: '#F1F5F9',
              paddingHorizontal: 12,
              paddingVertical: 4,
              borderRadius: 12,
              overflow: 'hidden',
            }}
          >
            {item.isToday
              ? t('common:today', { defaultValue: 'Hoy' })
              : item.isYesterday
                ? t('common:yesterday', { defaultValue: 'Ayer' })
                : item.dateString}
          </Text>
        </View>
      );
    }

    const msg = item.data;
    return (
      <ChatBubble
        message={msg.body}
        timestamp={new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: cubaTimeZone(msg.created_at) })}
        isOwn={msg.sender_id === userId}
        // Was hardcoded false, which made ChatBubble's double check
        // unreachable and the single check meaningless. read_at (00516) is the
        // fact behind it now.
        isRead={!!msg.read_at}
        theme="light"
      />
    );
  };

  // BUG-241: fetch rider name + avatar so the header shows the actual
  // passenger instead of the generic "Pasajero" placeholder.
  // TG-96: it starts from the rider the trip screen already loaded, so without a connection the
  // header keeps the name instead of "Pasajero" and a "?".
  const [riderInfo, setRiderInfo] = useState<RiderInfo | null>(() => knownRider(rideId, userId));
  useEffect(() => {
    if (!rideId) return;
    let cancelled = false;
    setRiderInfo(knownRider(rideId, userId));
    rideService.getRideWithRider(rideId)
      .then((data: RideWithRider | null) => {
        if (cancelled) return;
        // The server answered that this account does not see the ride: nothing of its
        // passenger stays on screen.
        if (!data) {
          setRiderInfo(null);
          return;
        }
        setRiderInfo({
          name: data.rider_name ?? 'Pasajero',
          avatarUrl: data.rider_avatar_url ?? null,
          userId: data.customer_id ?? null,
        });
      })
      .catch(() => { /* keep the rider we already had, or the placeholder */ });
    return () => { cancelled = true; };
  }, [rideId, userId]);
  const riderName = riderInfo?.name;
  const riderAvatarUrl = riderInfo?.avatarUrl;
  const riderInitial = riderName?.trim().charAt(0).toUpperCase();
  const riderUserId = riderInfo?.userId ?? null;

  // ── Safety: block / report the rider from the chat (Apple Guideline 1.2) ──
  // Block + report must be reachable in the chat context, not only post-ride.
  // Reuses already-deployed blockService + incidentService (incident_reports).
  const confirmBlock = (targetId: string) => {
    Alert.alert(
      t('chat.block_confirm_title', { defaultValue: '¿Bloquear pasajero?' }),
      t('chat.block_confirm_msg', { defaultValue: 'No volverás a emparejarte con este pasajero y no podrán chatear.' }),
      [
        { text: t('chat.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('chat.block_action', { defaultValue: 'Bloquear' }),
          style: 'destructive',
          onPress: async () => {
            try {
              await blockService.blockUser(targetId);
              Toast.show({ type: 'success', text1: t('chat.blocked_ok', { defaultValue: 'Pasajero bloqueado' }) });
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
      t('chat.report_confirm_title', { defaultValue: '¿Reportar pasajero?' }),
      t('chat.report_confirm_msg', { defaultValue: 'Enviaremos este viaje a nuestro equipo de seguridad para que lo revise.' }),
      [
        { text: t('chat.cancel', { defaultValue: 'Cancelar' }), style: 'cancel' },
        {
          text: t('chat.report_action', { defaultValue: 'Reportar' }),
          onPress: async () => {
            try {
              if (user?.id && rideId) {
                await incidentService.createSafetyReport({
                  ride_id: rideId,
                  reported_by: user.id,
                  against_user_id: targetId,
                  type: 'passenger_behavior',
                  description: 'Reportado por el conductor desde el chat del viaje.',
                });
              }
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
    if (!riderUserId) return;
    const blockLabel = t('chat.block_user', { defaultValue: 'Bloquear pasajero' });
    const reportLabel = t('chat.report_user', { defaultValue: 'Reportar pasajero' });
    const cancelLabel = t('chat.cancel', { defaultValue: 'Cancelar' });
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: [cancelLabel, blockLabel, reportLabel], cancelButtonIndex: 0, destructiveButtonIndex: 1 },
        (i) => {
          if (i === 1) confirmBlock(riderUserId);
          else if (i === 2) confirmReport(riderUserId);
        },
      );
    } else {
      Alert.alert(t('chat.safety_menu_title', { defaultValue: 'Seguridad' }), undefined, [
        { text: blockLabel, style: 'destructive', onPress: () => confirmBlock(riderUserId) },
        { text: reportLabel, onPress: () => confirmReport(riderUserId) },
        { text: cancelLabel, style: 'cancel' },
      ]);
    }
  };

  return (
    <Screen bg="lightPrimary">
      {/* Not KeyboardAvoidingView: on Android with edge-to-edge it left the
           input and Send under the keyboard (QA R2-07). */}
      <KeyboardAwareView>
        {/* Chat Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
          <Pressable onPress={() => router.back()} style={{ marginRight: 12, minWidth: 44, minHeight: 44, justifyContent: 'center' }}>
            <Ionicons name="chevron-back" size={24} color="#0F172A" />
          </Pressable>
          {/* BUG-241: Avatar — show photo if available, fallback to initial in branded circle */}
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#FFE5D9', alignItems: 'center', justifyContent: 'center', marginRight: 10, overflow: 'hidden' }}>
            {riderAvatarUrl ? (
              <Image source={{ uri: riderAvatarUrl }} style={{ width: 40, height: 40 }} resizeMode="cover" />
            ) : riderInitial ? (
              <Text style={{ fontSize: 16, fontWeight: '700', color: '#FF4D00', fontFamily: 'Inter' }}>
                {riderInitial}
              </Text>
            ) : (
              <Ionicons name="person" size={20} color="#FF4D00" />
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: '#0F172A', fontFamily: 'Inter' }}>
              {riderName || t('chat.rider', { defaultValue: 'Pasajero' })}
            </Text>
            {/* Was an unconditional "En línea" with no presence source behind
                 it — the header claimed the rider was there whether or not
                 they had the app open. Now it reflects Realtime presence on
                 the chat channel, and says only what that actually proves:
                 the rider has THIS chat open. Absent → nothing is shown,
                 rather than a comforting guess. */}
            {riderInChat && (
              <Text style={{ fontSize: 12, color: '#10B981', fontFamily: 'Inter' }}>
                {t('chat.in_chat', { defaultValue: 'En el chat' })}
              </Text>
            )}
          </View>
          {/* Safety menu (Apple Guideline 1.2): block / report the rider from
               the chat. Replaces the old dead call button. */}
          {riderUserId ? (
            <Pressable
              onPress={openSafetyMenu}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('chat.safety_menu_title', { defaultValue: 'Seguridad' })}
              style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name="ellipsis-vertical" size={22} color="#0F172A" />
            </Pressable>
          ) : null}
        </View>

        {/* Messages */}
        <FlatList
          ref={flatListRef}
          data={listItems}
          keyExtractor={(item: any, index: number) => (item.type === 'date' ? `date-${item.key}` : item.data.id)}
          renderItem={renderItem}
          accessibilityLiveRegion="polite"
          contentContainerStyle={{ padding: 16, flexGrow: 1, justifyContent: 'flex-end' }}
          ListEmptyComponent={
            // BUG-240: same redesign as client chat empty state.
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

        {/* Typing indicator */}
        {remoteTyping && <TypingIndicator theme="light" />}

        {/* Input bar */}
        <ChatInput
          onSend={handleSend}
          // Was four hardcoded replies. Two of them asked for
          // `chat.quick_waiting` / `chat.quick_thanks`, keys that exist in no
          // locale — so English and Portuguese drivers always read Spanish.
          // A third offered "Estoy en camino", which the shared source marks
          // as a RIDER line. Driving it from getQuickRepliesForRole keeps the
          // wording, the roles and the translations in one place.
          quickReplies={driverQuickReplies}
          theme="light"
          placeholder={t('chat.input_placeholder', { defaultValue: 'Escribe un mensaje...' })}
        />
      </KeyboardAwareView>
    </Screen>
  );
}
