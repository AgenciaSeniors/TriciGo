import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { midnightEmberScreen } from '@tricigo/theme';
import type { ChatDelivery } from '@/lib/chatDelivery';

interface ChatBubbleProps {
  message: string;
  timestamp: string;
  isOwn: boolean;
  /** Own messages: still on the phone (clock), on the server (check) or read by the rider (double check). */
  delivery?: ChatDelivery;
  /** What a screen reader says for `delivery` ("En cola", "Enviado", "Leído"). */
  deliveryLabel?: string;
  senderName?: string;
  theme?: 'light' | 'dark';
}

const DELIVERY_ICON = {
  queued: 'time-outline',
  sent: 'checkmark',
  read: 'checkmark-done',
} as const;

export function ChatBubble({
  message,
  timestamp,
  isOwn,
  delivery = 'sent',
  deliveryLabel,
  senderName,
  theme = 'dark',
}: ChatBubbleProps) {
  const isDark = theme === 'dark';
  const timestampStyle = isDark
    ? (isOwn ? styles.ownTimestampDark : styles.otherTimestampDark)
    : (isOwn ? styles.ownTimestampLight : styles.otherTimestampLight);

  return (
    <View style={[styles.container, isOwn ? styles.ownContainer : styles.otherContainer]}>
      {!isOwn && senderName && (
        <Text style={[styles.senderName, { color: isDark ? '#FF8A5C' : '#FF4D00' }]}>{senderName}</Text>
      )}
      <View style={[
        styles.bubble,
        isOwn ? styles.ownBubble : (isDark ? styles.otherBubbleDark : styles.otherBubbleLight),
      ]}>
        <Text style={[styles.messageText, isOwn ? styles.ownText : (isDark ? styles.otherTextDark : styles.otherTextLight)]}>
          {message}
        </Text>
        <View style={styles.metaRow}>
          <Text style={[styles.timestamp, timestampStyle]}>
            {timestamp}
          </Text>
          {/* A message still on the phone (sending, or in the offline queue)
              showed the "sent" check (TG-113): it gets a clock until the
              server row replaces it. */}
          {isOwn && (
            <View accessible={!!deliveryLabel} accessibilityLabel={deliveryLabel} style={{ marginLeft: 4 }}>
              <Ionicons
                name={DELIVERY_ICON[delivery]}
                size={14}
                color={isDark
                  ? (delivery === 'read' ? '#BFDBFE' : 'rgba(255,255,255,0.8)')
                  : midnightEmberScreen.text.primary}
              />
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    marginVertical: 2,
  },
  ownContainer: {
    alignItems: 'flex-end',
  },
  otherContainer: {
    alignItems: 'flex-start',
  },
  senderName: {
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter',
    marginBottom: 2,
    marginLeft: 12,
  },
  bubble: {
    maxWidth: '80%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
  },
  ownBubble: {
    backgroundColor: '#FF4D00',
    borderBottomRightRadius: 4,
  },
  otherBubbleDark: {
    backgroundColor: '#1c1c24',
    borderBottomLeftRadius: 4,
  },
  otherBubbleLight: {
    backgroundColor: '#E5E7EB',
    borderBottomLeftRadius: 4,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 20,
    fontFamily: 'Inter',
  },
  ownText: {
    color: '#FFFFFF',
  },
  otherTextDark: {
    color: '#F1F1F3',
  },
  otherTextLight: {
    color: '#0F172A',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  timestamp: {
    fontSize: 11,
    fontFamily: 'Inter',
  },
  ownTimestampDark: {
    color: 'rgba(255,255,255,0.85)',
  },
  // Even opaque white reaches only 3.33:1 against the orange bubble.
  ownTimestampLight: {
    color: midnightEmberScreen.text.primary,
  },
  otherTimestampDark: {
    color: 'rgba(255,255,255,0.6)',
  },
  otherTimestampLight: {
    color: midnightEmberScreen.text.secondary,
  },
});
