import React, { useState, useCallback, useRef } from 'react';
import { View, Pressable, FlatList, TextInput, useColorScheme } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Text } from '@tricigo/ui/Text';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { ticketBubbleColors } from '@tricigo/ui/ticketBubble';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber, cubanLight, cubanDark, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { supportService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import type { SupportTicket, TicketMessage } from '@tricigo/types';
import { cubaTimeZone } from '@tricigo/utils';

const STATUS_LABELS: Record<string, string> = {
  open: 'Abierto',
  in_progress: 'En proceso',
  waiting_user: 'Esperando respuesta',
  resolved: 'Resuelto',
  closed: 'Cerrado',
};

export default function DriverTicketDetailScreen() {
  const { t } = useTranslation('common');
  const { t: td } = useTranslation('driver');
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const { ticketId } = useLocalSearchParams<{ ticketId: string }>();
  const userId = useAuthStore((s) => s.user?.id);
  const flatListRef = useRef<FlatList>(null);

  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);

  const fetchData = useCallback(async () => {
    if (!ticketId) return;
    try {
      const [ticketData, messagesData] = await Promise.all([
        supportService.getTicket(ticketId),
        supportService.getMessages(ticketId),
      ]);
      setTicket(ticketData);
      setMessages(messagesData);
    } catch (err) {
      console.warn('[TicketDetail] Failed to load:', err);
    } finally {
      setLoading(false);
    }
  }, [ticketId]);

  // Again on every return to the screen and to the app: support answers and changes the status
  // from the panel (TG-94).
  useRefreshOnFocus(fetchData);

  const handleSend = async () => {
    if (!userId || !ticketId || !messageText.trim()) return;
    setSending(true);
    try {
      await supportService.sendMessage({
        ticket_id: ticketId,
        sender_id: userId,
        message: messageText.trim(),
      });
      setMessageText('');
      await fetchData();
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    } catch (err) {
      console.warn('[TicketDetail] Failed to send message:', err);
    } finally {
      setSending(false);
    }
  };

  const renderMessage = ({ item }: { item: TicketMessage }) => {
    const isOwn = item.sender_id === userId;
    const theirs = ticketBubbleColors(item.is_admin ? 'support' : 'other', isDark);
    const bubbleBg = isOwn ? midnightEmber.accent[500] : theirs.bubble;
    const bodyColor = isOwn ? midnightEmber.screen.text.inverse : theirs.text;
    return (
      <View className={`mb-3 ${isOwn ? 'items-end' : 'items-start'}`}>
        <View
          className="max-w-[80%] rounded-2xl px-4 py-2.5"
          style={{ backgroundColor: bubbleBg }}
        >
          {item.is_admin && (
            <Text variant="caption" className="font-semibold mb-0.5" style={{ color: isOwn ? midnightEmber.screen.text.inverse : theirs.label }}>
              {t('profile.support_label', { defaultValue: 'Soporte' })}
            </Text>
          )}
          <Text variant="bodySmall" style={{ color: bodyColor }}>
            {item.message}
          </Text>
        </View>
        <Text variant="caption" color="primary" className="mt-0.5 mx-1 opacity-40">
          {new Date(item.created_at).toLocaleTimeString('es-CU', {
            hour: '2-digit',
            minute: '2-digit',
            timeZone: cubaTimeZone(item.created_at),
          })}
        </Text>
      </View>
    );
  };

  const isClosed = ticket?.status === 'closed' || ticket?.status === 'resolved';

  return (
    <Screen bg={isDark ? 'dark' : 'white'} statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false}>
      {/* TG-104 R1-02: the page and its dividers run to the edges; the header, the
          messages and the reply bar each carry the 20 pt gutter once. */}
      <View style={{ flex: 1, backgroundColor: palette.bg.paper }}>
      <KeyboardAwareView>
        <View className="flex-1">
          {/* Header */}
          <View className="border-b border-[#E2E8F0]" style={{ paddingTop: SCREEN_HEADER_TOP, paddingHorizontal: SCREEN_GUTTER }}>
            <ScreenHeader
              title={ticket?.subject ?? 'Ticket'}
              subtitle={STATUS_LABELS[ticket?.status ?? 'open'] ?? ticket?.status}
              onBack={() => router.back()}
              marginBottom={12}
            />
          </View>

          {/* Messages */}
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={{ paddingVertical: 20, paddingHorizontal: SCREEN_GUTTER, flexGrow: 1 }}
            onContentSizeChange={() => {
              if (messages.length > 0) {
                flatListRef.current?.scrollToEnd({ animated: false });
              }
            }}
            ListEmptyComponent={
              !loading ? (
                <View className="flex-1 items-center justify-center">
                  <Text variant="bodySmall" color="primary" className="opacity-50">
                    {t('profile.ticket_no_messages', { defaultValue: 'No hay mensajes aún. Escribe el primero.' })}
                  </Text>
                </View>
              ) : null
            }
          />

          {/* Input bar */}
          {!isClosed ? (
            <View className="flex-row items-end py-3 border-t" style={{ paddingHorizontal: SCREEN_GUTTER, borderTopColor: midnightEmber.screen.line.default, backgroundColor: midnightEmber.screen.bg.surface }}>
              <TextInput
                className="flex-1 border rounded-2xl px-4 py-2.5 mr-2 max-h-24"
                style={{ borderColor: midnightEmber.screen.line.default, color: midnightEmber.screen.text.primary }}
                placeholder={t('profile.ticket_message_placeholder', { defaultValue: 'Escribe un mensaje...' })}
                placeholderTextColor={midnightEmber.screen.text.tertiary}
                value={messageText}
                onChangeText={setMessageText}
                multiline
              />
              <Pressable
                onPress={handleSend}
                disabled={!messageText.trim() || sending}
                className="w-10 h-10 rounded-full items-center justify-center"
                style={{ backgroundColor: messageText.trim() ? midnightEmber.accent[500] : midnightEmber.screen.line.default }}
              >
                <Ionicons
                  name="send"
                  size={18}
                  color={messageText.trim() ? midnightEmber.screen.text.inverse : midnightEmber.screen.text.tertiary}
                />
              </Pressable>
            </View>
          ) : (
            <View className="py-3 border-t" style={{ paddingHorizontal: SCREEN_GUTTER, borderTopColor: midnightEmber.screen.line.default, backgroundColor: midnightEmber.screen.bg.surface }}>
              <Text variant="bodySmall" color="primary" className="text-center opacity-50">
                {ticket?.status === 'resolved'
                  ? td('profile.ticket_resolved_notice', { defaultValue: 'Este ticket está resuelto' })
                  : td('profile.ticket_closed_notice', { defaultValue: 'Este ticket está cerrado' })}
              </Text>
            </View>
          )}
        </View>
      </KeyboardAwareView>
      </View>
    </Screen>
  );
}
