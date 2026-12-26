import React from 'react';
import { View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Button } from '../Button';
import { Text } from '../Text';

export interface GiftLoadErrorProps {
  message: string;
  onRetry: () => void;
  /** The ink on a card that keeps one colour in both themes: without it, the red follows the phone's theme. */
  ink?: string;
}

/** In place of the balance or the code that useGiftWallet could not read. */
export function GiftLoadError({ message, onRetry, ink }: GiftLoadErrorProps) {
  const { t } = useTranslation('common');
  return (
    <View className="items-center mt-2">
      <Text variant="bodySmall" color="error" className="text-center mb-2" style={ink ? { color: ink } : undefined} accessibilityRole="alert">
        {message}
      </Text>
      <Button title={t('retry', { defaultValue: 'Reintentar' })} variant="outline" size="sm" onPress={onRetry} />
    </View>
  );
}
