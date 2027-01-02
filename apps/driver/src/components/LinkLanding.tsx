import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { usePageScheme } from '@/hooks/usePageScheme';

/**
 * What a link shows for the instant before its screen: the page it opens on and
 * a spinner, as LinkLanding does in the rider app. It was near black, a dark
 * flash before a cream screen (TG-7). The routes that use it only redirect: they
 * read nothing and send nothing.
 */
export function LinkLanding() {
  const { t } = useTranslation('common');
  const { bg, accent } = usePageScheme() === 'dark' ? cubanDark : cubanLight;
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: bg.paper }}>
      <ActivityIndicator size="large" color={accent.orange} accessibilityLabel={t('loading')} />
    </View>
  );
}
