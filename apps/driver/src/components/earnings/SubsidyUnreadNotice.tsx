import React from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';

/**
 * TG-36: why Ganancias or Mis viajes shows a dash instead of what is left, and the way to ask again.
 * `color` is for a background of its own (Ganancias, Mis viajes); without it, the page's text color.
 * `forceDark` for a sheet that is dark in both themes (the end of the trip).
 * What TriciGo paid for a passenger's discount is part of it: without that amount any total is wrong.
 * `text` says what else could not be read (the commission, at the end of the trip).
 */
export function SubsidyUnreadNotice({ text, color, forceDark, retrying, onRetry }: { text?: string; color?: string; forceDark?: boolean; retrying: boolean; onRetry: () => void }) {
  const { t } = useTranslation('driver');
  return (
    <View testID="subsidy-unread" style={{ gap: 8, marginTop: 12 }}>
      <Text variant="bodySmall" color="primary" accessibilityRole="alert" style={color ? { color } : undefined}>{text ?? t('earnings.subsidy_unread')}</Text>
      <Button title={t('common.retry')} variant="outline" size="sm" forceDark={forceDark} loading={retrying} onPress={onRetry} />
    </View>
  );
}
