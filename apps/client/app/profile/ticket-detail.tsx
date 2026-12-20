import React, { useState, useCallback, useRef } from 'react';
import { View, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen } from '@tricigo/ui/Screen';
import { Text } from '@tricigo/ui/Text';
import { Card } from '@tricigo/ui/Card';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { IconButton } from '@tricigo/ui/IconButton';
import { Input } from '@tricigo/ui/Input';
import { KeyboardAwareView } from '@tricigo/ui/KeyboardAwareView';
import { ticketBubbleColors } from '@tricigo/ui/ticketBubble';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { supportService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useThemeStore } from '@/stores/theme.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import type { SupportTicket, TicketMessage } from '@tricigo/types';
import { logger, formatTimestamp } from '@tricigo/utils';
import { SkeletonCard } from '@tricigo/ui/Skeleton';

export default function TicketDetailScreen() {
  const { t } = useTranslation('common');
  const STATUS_LABELS: Record<string, string> = {
    open: t('profile.help_status_open'),
    in_progress: t('profile.help_status_in_progress'),
    waiting_user: t('profile.help_status_waiting_response'),
    resolved: t('profile.help_status_resolved'),
    closed: t('profile.help_status_closed'),
  };
  const { ticketId } = useLocalSearchParams<{ ticketId: string }>();
  const userId = useAuthStore((s) => s.user?.id);
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  const flatListRef = useRef<FlatList>(null);

  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [loading, setLoading] = useState(true);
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
    setLoading(true);
  }
  React.useEffect(() => () => { generationRef.current += 1; }, []);
  // Only the newest read of the current generation may change the screen.
  const readSeq = useRef(0);

  const fetchData = useCallback(async () => {
    if (!ticketId) return;
    const generation = generationRef.current;
    const seq = ++readSeq.current;
    const current = () => generation === generationRef.current && seq === readSeq.current;
    try {
      const [ticketData, messagesData] = await Promise.all([
        supportService.getTicket(ticketId),
        supportService.getMessages(ticketId),
      ]);
      if (!current()) return;
      setTicket(ticketData);
      setMessages(messagesData);
    } catch (err) {
      if (!current()) return;
      logger.warn('[TicketDetail] Failed to load:', { error: String(err) });
    } finally {
      if (current()) setLoading(false);
    }
  }, [ticketId]);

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
      logger.warn('[TicketDetail] Failed to send message');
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
    // A failed reload after a saved reply is not a failed send: fetchData handles its own errors.
    await fetchData();
    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);
  };

  const renderMessage = ({ item }: { item: TicketMessage }) => {
    const isOwn = item.sender_id === userId;
    const theirs = ticketBubbleColors(item.is_admin ? 'support' : 'other', isDark);
    return (
      <View className={`mb-3 ${isOwn ? 'items-end' : 'items-start'}`}>
        <View
          className={`max-w-[80%] rounded-2xl px-4 py-2.5 ${isOwn ? 'bg-primary-500' : ''}`}
          style={isOwn ? undefined : { backgroundColor: theirs.bubble }}
        >
          {item.is_admin && (
            <Text variant="caption" className="font-semibold mb-0.5" style={{ color: isOwn ? '#FFFFFF' : theirs.label }}>
              {t('profile.support_label')}
            </Text>
          )}
          <Text variant="bodySmall" style={{ color: isOwn ? '#FFFFFF' : theirs.text }}>
            {item.message}
          </Text>
        </View>
        <Text variant="caption" color="tertiary" className="mt-0.5 mx-1">
          {formatTimestamp(item.created_at, 'relative')}
        </Text>
      </View>
    );
  };

  const isClosed = ticket?.status === 'closed' || ticket?.status === 'resolved';

  if (loading) {
    return (
      <Screen bg="cuban">
        <View className="px-5 pt-4">
          <ScreenHeader title="Ticket" onBack={() => router.back()} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={4} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="cuban">
      <KeyboardAwareView>
        <View className="flex-1">
          {/* Header */}
          <View className="px-5 pt-4 pb-3 border-b border-neutral-100">
            <ScreenHeader
              title={ticket?.subject ?? 'Ticket'}
              onBack={() => router.back()}
              className="mb-0"
            />
            <Text variant="caption" color="tertiary" className="ml-13">
              {STATUS_LABELS[ticket?.status ?? 'open'] ?? ticket?.status}
            </Text>
          </View>

          {/* Messages */}
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={{ padding: 20, flexGrow: 1 }}
            onContentSizeChange={() => {
              if (messages.length > 0) {
                flatListRef.current?.scrollToEnd({ animated: false });
              }
            }}
            ListEmptyComponent={
              !loading ? (
                <View className="flex-1 items-center justify-center">
                  <Text variant="bodySmall" color="tertiary">
                    {t('profile.ticket_no_messages')}
                  </Text>
                </View>
              ) : null
            }
          />

          {/* Input bar */}
          {!isClosed && sendFailed ? (
            <View className="px-4 pt-3 bg-white dark:bg-neutral-900" accessibilityLiveRegion="polite" accessibilityRole="alert">
              <Text variant="caption" color="error">
                {t('profile.ticket_send_failed', { defaultValue: 'No se pudo enviar tu mensaje. Revisa la conversación por si ya llegó y toca enviar para intentarlo de nuevo.' })}
              </Text>
            </View>
          ) : null}
          {!isClosed ? (
            <View className="flex-row items-end px-4 py-3 border-t border-neutral-100 bg-white dark:bg-neutral-900">
              <View className="flex-1 mr-2">
                <Input
                  placeholder={t('profile.ticket_message_placeholder')}
                  value={messageText}
                  onChangeText={setMessageText}
                  multiline
                  className="mb-0"
                />
              </View>
              <IconButton
                icon="send"
                variant={messageText.trim() ? 'primary' : 'secondary'}
                size="md"
                onPress={handleSend}
                disabled={!messageText.trim() || sending}
              />
            </View>
          ) : (
            <View className="px-4 py-3 border-t border-neutral-100 bg-neutral-50 dark:bg-neutral-900">
              <Text variant="bodySmall" color="tertiary" className="text-center">
                {t('profile.ticket_closed_message', { status: STATUS_LABELS[ticket?.status ?? 'closed'] })}
              </Text>
            </View>
          )}
        </View>
      </KeyboardAwareView>
    </Screen>
  );
}
