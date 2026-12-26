import React from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { AssistantHeaderButton } from '@/components/assistant/AssistantEntry';
import { useAssistantEntry } from '@/hooks/useAssistant';

export default function OnboardingLayout() {
  const { t } = useTranslation('driver');
  const assistant = useAssistantEntry();
  const language = <LanguageSwitcher variant="compact" />;
  const right = assistant ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <AssistantHeaderButton character={assistant.character} />
      {language}
    </View>
  ) : language;

  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: midnightEmber.map.bg.canvas },
        headerTintColor: midnightEmber.map.text.primary,
        headerTitleStyle: { fontWeight: 'bold' },
        animation: 'slide_from_right',
        headerRight: () => right,
        // iOS 26 puts what goes in the header inside a glass capsule of its own, around ours. Only iOS reads this.
        unstable_headerRightItems: () => [{ type: 'custom', element: right, hidesSharedBackground: true }],
      }}
    >
      <Stack.Screen name="personal-info" options={{ title: t('onboarding.step_personal') }} />
      <Stack.Screen name="vehicle-info" options={{ title: t('onboarding.step_vehicle') }} />
      <Stack.Screen name="documents" options={{ title: t('onboarding.step_documents') }} />
      <Stack.Screen name="review" options={{ title: t('onboarding.step_review') }} />
      {/* It has its own card to the assistant. */}
      <Stack.Screen name="pending" options={{ title: '', headerBackVisible: false, headerLeft: () => null, headerRight: () => <LanguageSwitcher variant="compact" /> }} />
      <Stack.Screen name="assistant" options={{ headerShown: false }} />
    </Stack>
  );
}
