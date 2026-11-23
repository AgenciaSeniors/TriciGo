import React from 'react';
import { View, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Card } from '@tricigo/ui/Card';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatTime } from '@tricigo/utils';
import { colors } from '@tricigo/theme';
import { deliveryProofRows, type DeliveryProofFields } from '@/lib/deliveryProof';

interface DeliveryProofCardProps {
  details: DeliveryProofFields;
}

/**
 * What a finished delivery proves (QA R9-05): who received the package, when the driver
 * confirmed the recipient's code (server time, shown in Cuba time) and the drop-off photo.
 * Before this, a delivery ended like a ride and left no trace of the hand-over.
 */
export function DeliveryProofCard({ details }: DeliveryProofCardProps) {
  const { t } = useTranslation('rider');
  const { recipient, confirmedAt, photoUrl } = deliveryProofRows(details, formatTime);

  return (
    <Card variant="elevated" padding="lg" className="w-full mb-4">
      <View className="flex-row items-center mb-2">
        <Ionicons name="cube" size={18} color={colors.brand.orange} />
        <Text variant="label" className="ml-2">
          {t('delivery_trip.proof_title')}
        </Text>
      </View>
      {recipient ? (
        <Text variant="body" className="mb-1">
          {t('delivery_trip.delivered_to', { name: recipient })}
        </Text>
      ) : null}
      {confirmedAt ? (
        <Text variant="caption" color="secondary" className="mb-1">
          {t('delivery_trip.code_confirmed_at', { time: confirmedAt })}
        </Text>
      ) : null}
      {photoUrl ? (
        <View className="mt-2">
          <Text variant="caption" color="secondary" className="mb-1">
            {t('delivery_trip.photo_label')}
          </Text>
          <Image
            source={{ uri: photoUrl }}
            style={{ width: '100%', height: 180, borderRadius: 12 }}
            resizeMode="cover"
            accessibilityLabel={t('delivery_trip.photo_label')}
          />
        </View>
      ) : null}
    </Card>
  );
}
