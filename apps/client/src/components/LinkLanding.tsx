import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { useTokens } from '@/hooks/useTokens';

/**
 * What a link shows for the instant before its screen: the app's page and a
 * spinner. It was near black in every theme, a dark flash before a light screen
 * (TG-7). The routes that use it only redirect: they read nothing and send
 * nothing.
 */
export function LinkLanding() {
  const { t } = useTranslation('common');
  const tokens = useTokens();
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: tokens.bg.paper }}>
      <ActivityIndicator size="large" color={tokens.accent.orange} accessibilityLabel={t('loading')} />
    </View>
  );
}
