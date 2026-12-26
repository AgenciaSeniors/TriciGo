import React from 'react';
import { Stack } from 'expo-router';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

export default function OnboardingLayout() {
  const { t } = useTranslation('driver');

  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: midnightEmber.map.bg.canvas },
        headerTintColor: midnightEmber.map.text.primary,
        headerTitleStyle: { fontWeight: 'bold' },
        animation: 'slide_from_right',
        headerRight: () => <LanguageSwitcher variant="compact" />,
        // iOS 26 puts what goes in the header inside a glass capsule of its own, around ours. Only iOS reads this.
        unstable_headerRightItems: () => [
          { type: 'custom', element: <LanguageSwitcher variant="compact" />, hidesSharedBackground: true },
        ],
      }}
    >
      <Stack.Screen name="personal-info" options={{ title: t('onboarding.step_personal') }} />
      <Stack.Screen name="vehicle-info" options={{ title: t('onboarding.step_vehicle') }} />
      <Stack.Screen name="documents" options={{ title: t('onboarding.step_documents') }} />
      <Stack.Screen name="review" options={{ title: t('onboarding.step_review') }} />
      <Stack.Screen name="pending" options={{ title: '', headerBackVisible: false, headerLeft: () => null }} />
    </Stack>
  );
}
