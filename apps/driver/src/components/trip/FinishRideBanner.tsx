import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';

interface FinishRideBannerProps {
  onPress: () => void;
  disabled?: boolean;
}

export function FinishRideBanner({ onPress, disabled }: FinishRideBannerProps) {
  const { t } = useTranslation('driver');
  return (
    <View style={{ padding: 16, marginBottom: 12, gap: 10, borderRadius: midnightEmber.radius.card,
      backgroundColor: midnightEmber.accent.glow, borderWidth: 1, borderColor: midnightEmber.accent[500] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Ionicons name="flag-outline" size={22} color={midnightEmber.accent[500]} />
        <Text variant="body" style={{ color: midnightEmber.map.text.primary, fontWeight: '700', flex: 1 }}>
          {t('trip.finish_banner_title', { defaultValue: '¿Ya dejaste al pasajero en su destino?' })}
        </Text>
      </View>
      <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary }}>
        {t('trip.finish_banner_body', { defaultValue: 'Si ya hiciste el viaje, termínalo y cobra.' })}
      </Text>
      <Button title={t('trip.finish_button', { defaultValue: 'Ya terminé el viaje' })}
        fullWidth forceDark onPress={onPress} disabled={disabled} style={{ minHeight: 48 }} />
    </View>
  );
}