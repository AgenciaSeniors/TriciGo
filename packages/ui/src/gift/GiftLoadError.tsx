import React from 'react';
import { View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Button } from '../Button';
import { Text } from '../Text';

export interface GiftLoadErrorProps {
  message: string;
  onRetry: () => void;
}

/** In place of the balance or the code that useGiftWallet could not read. */
export function GiftLoadError({ message, onRetry }: GiftLoadErrorProps) {
  const { t } = useTranslation('common');
  return (
    <View className="items-center mt-2">
      <Text variant="bodySmall" color="error" className="text-center mb-2" accessibilityRole="alert">
        {message}
      </Text>
      <Button title={t('retry', { defaultValue: 'Reintentar' })} variant="outline" size="sm" onPress={onRetry} />
    </View>
  );
}
