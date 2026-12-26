import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { AssistantHeaderButton } from '@/components/assistant/AssistantEntry';
import { useAssistantEntry } from '@/hooks/useAssistant';
import { refreshAssistantOpen } from '@/stores/assistant.store';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';

export default function OnboardingLayout() {
  const { t } = useTranslation('driver');
  const assistant = useAssistantEntry();
  // It answers drivers, and they become one in the middle of these steps: this layout keeps the focus
  // through all of them, so nothing else would ask again.
  const userId = useAuthStore((state) => state.user?.id);
  const profileId = useOnboardingStore((state) => state.driverProfileId);
  const asked = useRef(profileId);
  useEffect(() => {
    if (!userId || !profileId || asked.current === profileId) return;
    asked.current = profileId;
    void refreshAssistantOpen(userId);
  }, [userId, profileId]);

  const language = <LanguageSwitcher variant="compact" />;
  const right = assistant ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <AssistantHeaderButton character={assistant.character} />
      {language}
    </View>
  ) : language;
  // iOS 26 puts what goes in the header inside a glass capsule of its own, around ours. Only iOS reads this, and
  // there it goes before headerRight: a screen that changes one changes both.
  const withoutCapsule = (element: React.ReactElement) => () => [{ type: 'custom' as const, element, hidesSharedBackground: true }];

  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: midnightEmber.map.bg.canvas },
        headerTintColor: midnightEmber.map.text.primary,
        headerTitleStyle: { fontWeight: 'bold' },
        animation: 'slide_from_right',
        headerRight: () => right,
        unstable_headerRightItems: withoutCapsule(right),
      }}
    >
      <Stack.Screen name="personal-info" options={{ title: t('onboarding.step_personal') }} />
      <Stack.Screen name="vehicle-info" options={{ title: t('onboarding.step_vehicle') }} />
      <Stack.Screen name="documents" options={{ title: t('onboarding.step_documents') }} />
      <Stack.Screen name="review" options={{ title: t('onboarding.step_review') }} />
      {/* It has its own card to the assistant. */}
      <Stack.Screen
        name="pending"
        options={{ title: '', headerBackVisible: false, headerLeft: () => null, headerRight: () => language, unstable_headerRightItems: withoutCapsule(language) }}
      />
      <Stack.Screen name="assistant" options={{ headerShown: false }} />
    </Stack>
  );
}
