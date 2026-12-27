import React from 'react';
import { View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import type { Ride } from '@tricigo/types';
import { canCancelScheduledPriceRise, formatRideAmount, scheduledPriceIsHigher, scheduledRidePriceMessage } from '@tricigo/utils';

/** The server's updated quote, beside the fare while searching and before pickup. */
export function ScheduledRidePriceNotice({ ride, textColor }: { ride: Ride; textColor?: string }) {
  const { t } = useTranslation('common');
  if (!ride.is_scheduled) return null;
  const price = scheduledRidePriceMessage(ride, (cup) => formatRideAmount(ride, cup));
  return (
    <View style={{ width: '100%', gap: 4, marginBottom: 12 }}>
      {price && <Text variant="bodySmall" style={{ color: textColor }}>{t(price.key, { ...price })}</Text>}
      {canCancelScheduledPriceRise(ride) && (
        <Text variant="bodySmall" style={{ color: textColor }}>
          {t(scheduledPriceIsHigher(ride) ? 'schedule.free_price_cancel' : 'schedule.free_cancel')}
        </Text>
      )}
    </View>
  );
}
