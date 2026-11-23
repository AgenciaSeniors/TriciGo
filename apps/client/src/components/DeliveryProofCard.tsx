import React from 'react';
import { View, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Card } from '@tricigo/ui/Card';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { formatTime } from '@tricigo/utils';
import { colors } from '@tricigo/theme';
import type { DeliveryDetails } from '@tricigo/api';

interface DeliveryProofCardProps {
  details: Pick<DeliveryDetails, 'recipient_name' | 'delivery_otp_validated_at' | 'delivery_photo_url'>;
}

/**
 * What a finished delivery proves (QA R9-05): who received the package, when the driver
 * confirmed the recipient's code (server time, shown in Cuba time) and the drop-off photo.
 * Before this, a delivery ended like a ride and left no trace of the hand-over.
 */
export function DeliveryProofCard({ details }: DeliveryProofCardProps) {
  const { t } = useTranslation('rider');
  const recipient = details.recipient_name?.trim();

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
      {details.delivery_otp_validated_at ? (
        <Text variant="caption" color="secondary" className="mb-1">
          {t('delivery_trip.code_confirmed_at', { time: formatTime(details.delivery_otp_validated_at) })}
        </Text>
      ) : null}
      {details.delivery_photo_url ? (
        <View className="mt-2">
          <Text variant="caption" color="secondary" className="mb-1">
            {t('delivery_trip.photo_label')}
          </Text>
          <Image
            source={{ uri: details.delivery_photo_url }}
            style={{ width: '100%', height: 180, borderRadius: 12 }}
            resizeMode="cover"
            accessibilityLabel={t('delivery_trip.photo_label')}
          />
        </View>
      ) : null}
    </Card>
  );
}
