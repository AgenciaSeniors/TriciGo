import React, { useState, useCallback, useRef } from 'react';
import { View, Pressable, FlatList, TextInput, ActivityIndicator } from 'react-native';
import { usePageScheme } from '@/hooks/usePageScheme';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { HEADER_TITLE_FITS, ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { ErrorState } from '@tricigo/ui/ErrorState';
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
  const colorScheme = usePageScheme();
  const isDark = colorScheme === 'dark';
  const palette = isDark ? cubanDark : cubanLight;
  const { ticketId } = useLocalSearchParams<{ ticketId: string }>();
  const userId = useAuthStore((s) => s.user?.id);
  const flatListRef = useRef<FlatList>(null);

  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  // 'ready' only once both reads answered and the ticket came back: until then the screen must not
  // say the ticket is open nor invite to write (TG-245).
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const readSeq = useRef(0);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);

  // TG-328: every operation belongs to one scope (account + ticket) and one generation of it. The
  // generation moves on every scope change, also back to a ticket seen before (A -> B -> A), and on
  // unmount, so a late answer of an old send or read never touches what the screen shows now.
  const scopeKey = `${userId ?? ''}:${ticketId ?? ''}`;
  const generationRef = useRef(0);
  const scopeKeyRef = useRef(scopeKey);
  const sendingRef = useRef(false);
  if (scopeKeyRef.current !== scopeKey) {
    scopeKeyRef.current = scopeKey;
    generationRef.current += 1;
    sendingRef.current = false;
  }
  const [stateScope, setStateScope] = useState(scopeKey);
  const [sendFailed, setSendFailed] = useState(false);
  if (stateScope !== scopeKey) {
    // The send state is of the scope it started in: a new ticket starts free to send.
    setStateScope(scopeKey);
    setSending(false);
    setSendFailed(false);
    // The read state too: the new scope shows nothing of the old one and loads on its own.
    setTicket(null);
    setMessages([]);
    setLoadState('loading');
  }
  React.useEffect(() => () => { generationRef.current += 1; }, []);

  const fetchData = useCallback(async () => {
    if (!ticketId) return;
    // Only the newest read of the current generation may change the screen: a late answer of an
    // older one is dropped.
    const generation = generationRef.current;
    const seq = ++readSeq.current;
    const stale = () => seq !== readSeq.current || generation !== generationRef.current;
    try {
      const [ticketData, messagesData] = await Promise.all([
        supportService.getTicket(ticketId),
        supportService.getMessages(ticketId),
      ]);
      if (stale()) return;
      if (!ticketData) {
        setTicket(null);
        setMessages([]);
        setLoadState('unavailable');
        return;
      }
      setTicket(ticketData);
      setMessages(messagesData);
      setLoadState('ready');
    } catch (err) {
      if (stale()) return;
      console.warn('[TicketDetail] Failed to load:', err);
      // Any read that fails confirms nothing, also a refresh after a good read: the ticket may have
      // been resolved meanwhile, so the screen stops showing its status and the reply box (TG-245).
      setLoadState('unavailable');
    }
  }, [ticketId]);

  const retry = useCallback(() => {
    setLoadState('loading');
    void fetchData();
  }, [fetchData]);

  // Again on every return to the screen and to the app: support answers and changes the status
  // from the panel (TG-94).
  useRefreshOnFocus(fetchData);
  // A scope change is not a focus event: the new scope starts its own read here, while the old
  // read's answer is dropped by its generation (TG-328 review, round 2).
  const readScopeRef = useRef(scopeKey);
  React.useEffect(() => {
    if (readScopeRef.current === scopeKey) return;
    readScopeRef.current = scopeKey;
    void fetchData();
  }, [scopeKey, fetchData]);

  // TG-328: the send is locked until it settles, a failed send says so beside the composer and keeps
  // the field as it is, and a success only clears the field if it still holds what was sent.
  const draftRef = useRef(messageText);
  draftRef.current = messageText;

  const handleSend = async () => {
    const draft = messageText;
    const body = draft.trim();
    if (!userId || !ticketId || !body || sendingRef.current) return;
    const generation = generationRef.current;
    const current = () => generation === generationRef.current;
    sendingRef.current = true;
    setSending(true);
    setSendFailed(false);
    let sent = false;
    try {
      await supportService.sendMessage({ ticket_id: ticketId, sender_id: userId, message: body });
      sent = true;
    } catch {
      console.warn('[TicketDetail] Failed to send message');
      if (current()) setSendFailed(true);
    } finally {
      // An old send releases nothing: the lock and the button now belong to the new scope.
      if (current()) {
        sendingRef.current = false;
        setSending(false);
      }
    }
    if (!sent || !current()) return;
    if (draftRef.current === draft) setMessageText('');
    // A failed reload after a saved reply is not a failed send: fetchData handles its own errors (TG-245).
    await fetchData();
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);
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

  const ready = loadState === 'ready' && ticket !== null;
  const isClosed = ticket?.status === 'closed' || ticket?.status === 'resolved';

  return (
    <Screen bg="cuban" statusBarStyle={isDark ? 'light-content' : 'dark-content'} padded={false}>
      {/* TG-104 R1-02: the page and its dividers run to the edges; the header, the
          messages and the reply bar each carry the 20 pt gutter once. */}
      <View style={{ flex: 1, backgroundColor: palette.bg.paper }}>
      <KeyboardAwareView>
        <View className="flex-1">
          {/* Header */}
          <View className="border-b border-[#E2E8F0]" style={{ paddingTop: SCREEN_HEADER_TOP, paddingHorizontal: SCREEN_GUTTER }}>
            <ScreenHeader
              title={ticket?.subject ?? 'Ticket'}
              titleLines={ticket && ticket.subject.length > HEADER_TITLE_FITS ? 2 : undefined}
              // TG-245: no status until both reads confirmed it.
              subtitle={ready ? STATUS_LABELS[ticket.status] ?? ticket.status : undefined}
              onBack={() => router.back()}
              marginBottom={12}
            />
          </View>

          {loadState === 'loading' ? (
            <View className="flex-1 items-center justify-center">
              <ActivityIndicator
                size="large"
                color={palette.accent.orange}
                accessibilityLabel={td('profile.ticket_loading', { defaultValue: 'Cargando el ticket' })}
              />
            </View>
          ) : loadState === 'unavailable' ? (
            <ErrorState
              title={td('profile.ticket_unavailable_title', { defaultValue: 'No pudimos cargar este ticket' })}
              description={td('profile.ticket_unavailable_body', { defaultValue: 'Revisa tu conexión e intenta de nuevo.' })}
              onRetry={retry}
            />
          ) : (
          /* Messages */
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
            ListHeaderComponent={ready && ticket.subject.length > HEADER_TITLE_FITS
              ? <Text variant="body" className="font-semibold mb-4" style={{ color: palette.ink.primary }}>{ticket.subject}</Text> : null}
            ListEmptyComponent={
              ready ? (
                <View className="flex-1 items-center justify-center">
                  <Text variant="bodySmall" color="primary" className="opacity-50">
                    {t('profile.ticket_no_messages', { defaultValue: 'No hay mensajes aún. Escribe el primero.' })}
                  </Text>
                </View>
              ) : null
            }
          />
          )}

          {/* Input bar */}
          {ready && !isClosed && sendFailed ? (
            <View
              className="pt-3"
              style={{ paddingHorizontal: SCREEN_GUTTER, backgroundColor: midnightEmber.screen.bg.surface }}
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              <Text variant="caption" color="error" style={{ color: colors.error.dark }}>
                {t('profile.ticket_send_failed', { defaultValue: 'No se pudo enviar tu mensaje. Revisa la conversación por si ya llegó y toca enviar para intentarlo de nuevo.' })}
              </Text>
            </View>
          ) : null}
          {!ready ? null : !isClosed ? (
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
