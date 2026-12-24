import React from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';

/**
 * TG-36: why Ganancias or Mis viajes shows a dash instead of what is left, and the way to ask again.
 * `color` is for a background of its own (Ganancias, Mis viajes); without it, the page's text color.
 * What TriciGo paid for a passenger's discount is part of it: without that amount any total is wrong.
 */
export function SubsidyUnreadNotice({ color, retrying, onRetry }: { color?: string; retrying: boolean; onRetry: () => void }) {
  const { t } = useTranslation('driver');
  return (
    <View testID="subsidy-unread" style={{ gap: 8, marginTop: 12 }}>
      <Text variant="bodySmall" color="primary" accessibilityRole="alert" style={color ? { color } : undefined}>{t('earnings.subsidy_unread')}</Text>
      <Button title={t('common.retry')} variant="outline" size="sm" loading={retrying} onPress={onRetry} />
    </View>
  );
}
