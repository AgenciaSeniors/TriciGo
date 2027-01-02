import React from 'react';
import { Image, Pressable, View, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { useAssistantOpen } from '@/hooks/useAssistant';
import { useTokens } from '@/hooks/useTokens';
import { CAST } from './looks';

/** The door to the assistant (TG-38), in Help. Only when it would answer: otherwise Help is as it always was. */
export function AssistantEntry({ style }: { style?: ViewStyle }) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  if (!useAssistantOpen()) return null;
  return (
    <Pressable
      onPress={() => router.push('/profile/assistant')}
      accessibilityRole="button"
      accessibilityLabel={`${t('assistant.entry_title')}. ${t('assistant.entry_body')}`}
      style={{ backgroundColor: tokens.bg.elev1, borderRadius: 16, overflow: 'hidden', borderWidth: 1.5, borderColor: tokens.accent.orange, ...style }}
    >
      {/* The whole width: they stand from one end to the other. The box gives the size: without a height, React
          Native draws a picture of the app as tall as its file, and only one of the four is in sight. */}
      <View style={{ width: '100%', aspectRatio: CAST.street.ratio, backgroundColor: '#E9D5B7' }}>
        <Image testID="assistant-street" source={CAST.street.source} fadeDuration={0} accessible={false} style={{ width: '100%', height: '100%' }} />
      </View>
      <View style={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}>
        <View style={{ flex: 1 }}>
          <Text variant="body" style={{ color: tokens.ink.primary, fontWeight: '600' }}>{t('assistant.entry_title')}</Text>
          <Text variant="bodySmall" style={{ color: tokens.ink.secondary }}>{t('assistant.entry_body')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={tokens.ink.secondary} />
      </View>
    </Pressable>
  );
}
