import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import {
  ridePaymentTexts,
  ridePaymentView,
  shownRidePaymentKind,
  type RidePaymentInput,
  type RidePaymentKind,
  type RidePaymentSplit,
} from '@tricigo/utils';
import { isDeliveryRide } from '@/lib/deliveryCopy';
import { useThemeStore } from '@/stores/theme.store';

interface RidePaymentLineProps {
  ride: RidePaymentInput & { ride_mode?: string | null; requester_rides_along?: boolean | null };
  /**
   * The ride's fare splits: with invitees the rider pays their own part. Null while the
   * splits of a split ride have not been read: the line waits rather than say the whole
   * fare as the rider's (TG-109).
   */
  splits?: ReadonlyArray<RidePaymentSplit> | null;
}

const ICONS: Record<RidePaymentKind, React.ComponentProps<typeof Ionicons>['name']> = {
  cash: 'cash-outline',
  tricicoin: 'wallet-outline',
  mixed: 'cash-outline',
  corporate: 'business-outline',
};

/**
 * The amount the rider pays and how, from the search to the end of the ride (TG-109).
 * Prominent at the destination, a plain row before it, and a caption once closed.
 */
export function RidePaymentLine({ ride, splits = [] }: RidePaymentLineProps) {
  const { t } = useTranslation('rider');
  const isDark = useThemeStore((s) => s.resolvedScheme) === 'dark';
  if (ride.is_split === true && splits == null) return null;
  const view = ridePaymentView(ride, splits ?? []);
  if (!view) return null;
  // The rule and the texts are shared with the web ride page (@tricigo/utils, ridePayment.ts).
  const { main, notes } = ridePaymentTexts(view, isDeliveryRide(ride) || ride.requester_rides_along === false);
  const mainText = t(main.key, main.values);
  const noteTexts = notes.map((note) => t(note.key, note.values));
  const label = [mainText, ...noteTexts].join(' ');

  if (view.phase === 'closed') {
    return (
      <View testID="ride-payment-line" className="items-center mb-2 px-4" accessible accessibilityLabel={label}>
        <Text variant="caption" color="secondary" className="text-center">{mainText}</Text>
        {noteTexts.map((note) => (
          <Text key={note} variant="caption" color="tertiary" className="text-center mt-1">{note}</Text>
        ))}
      </View>
    );
  }

  const arrived = view.phase === 'arrived';
  const accent = '#FF4D00';
  return (
    <View
      testID="ride-payment-line"
      accessible
      accessibilityLabel={label}
      accessibilityLiveRegion={arrived ? 'polite' : 'none'}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginHorizontal: 16,
        marginTop: arrived ? 12 : 8,
        marginBottom: 8,
        paddingVertical: arrived ? 14 : 10,
        paddingHorizontal: 14,
        borderRadius: 14,
        borderWidth: arrived ? 1.5 : 1,
        borderColor: arrived ? accent : isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
        backgroundColor: arrived
          ? (isDark ? 'rgba(255,77,0,0.14)' : '#FFF5F0')
          : (isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)'),
      }}
    >
      <Ionicons name={ICONS[shownRidePaymentKind(view)]} size={arrived ? 24 : 18} color={accent} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, marginLeft: 10 }}>
        <Text variant={arrived ? 'h4' : 'bodySmall'} style={{ fontWeight: '700' }}>{mainText}</Text>
        {noteTexts.map((note) => (
          <Text key={note} variant="caption" color="secondary" style={{ marginTop: 4 }}>{note}</Text>
        ))}
      </View>
    </View>
  );
}
