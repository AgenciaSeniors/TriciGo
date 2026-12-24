import React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';

/**
 * The booking sheet's main button (TG-106). The label on the left and the price
 * on the right, each in one line: "Solicitar viaje Triciclo · 1,842 TriciCoin"
 * used to wrap, and the price ended up split under the label. The label shrinks
 * before it wraps; the price never does. The accessible name is the whole text,
 * as before ("Solicitar viaje Triciclo · 1,250 CUP").
 *
 * Dark ink on the orange (TG-399): white on primary-500 is 3.3:1 and fails the
 * 4.5:1 that normal text needs; neutral-950 reads at 5.7:1, and at 4.7:1 on the
 * pressed primary-600, the same ink as the shared primary Button.
 */
const INK = colors.neutral[950];
export function BookingRequestButton({
  label,
  price,
  onPress,
  disabled = false,
  loading = false,
}: {
  label: string;
  price?: string | null;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={price ? `${label} · ${price}` : label}
      accessibilityState={{ disabled: off, busy: loading }}
      disabled={off}
      onPress={onPress}
      // An object, not a style function: iOS dropped a function's layout (TG-150).
      style={{ marginTop: 8 }}
    >
      {({ pressed }) => (
        <View
          testID="booking-request-button"
          style={{
            minHeight: 56,
            borderRadius: 16,
            paddingHorizontal: 20,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: price ? 'space-between' : 'center',
            gap: 12,
            backgroundColor: pressed && !off ? colors.primary[600] : colors.primary[500],
            opacity: off ? 0.5 : 1,
          }}
        >
          {loading ? <ActivityIndicator color={INK} size="small" /> : null}
          <Text
            testID="booking-request-label"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={{ flexShrink: 1, color: INK, fontSize: 17, fontWeight: '700', textAlign: price ? 'left' : 'center' }}
          >
            {label}
          </Text>
          {price ? (
            <Text testID="booking-request-price" numberOfLines={1} style={{ flexShrink: 0, color: INK, fontSize: 17, fontWeight: '800' }}>
              {price}
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}
