import React from 'react';
import { ActivityIndicator, Pressable, View, useWindowDimensions } from 'react-native';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';

/**
 * The booking sheet's main button (TG-106). The name on the left and the price on the right, each in
 * one line; the name can shrink to 12.75 points before it is cut, the price never does.
 * With large text or on a very narrow screen they go one above the other, at their whole size.
 * The accessible name is the whole text,
 * as before ("Solicitar viaje Triciclo · 1,250 CUP").
 *
 * Dark ink on the orange (TG-399): white on primary-500 is 3.3:1 and fails the
 * 4.5:1 that normal text needs; neutral-950 reads at 5.7:1, and at 4.7:1 on the
 * pressed primary-600, the same ink as the shared primary Button.
 *
 * It also takes that Button's two looks when it cannot be pressed (TG-101): busy
 * keeps the orange and shows the spinner, and off for any other reason uses the
 * quiet colours of each theme. It was the whole button at 50 %, so its text read
 * at 2.3:1 in dark and at 1.9:1 in light.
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
  const scheme = useThemeStore((s) => s.resolvedScheme);
  const { width, fontScale } = useWindowDimensions();
  // One row only where both texts fit whole: a phone of 360 or more with the text at its normal size.
  const stacked = width / Math.min(Math.max(fontScale, 1), 2) < 360;
  const off = disabled || loading;
  const quiet = disabled && !loading ? buttonDisabledColors[scheme] : null;
  const ink = quiet ? quiet.label : INK;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={price ? `${label} · ${price}` : label}
      accessibilityState={{ disabled: off, busy: loading }}
      disabled={off}
      onPress={onPress}
      // An object, not a style function: iOS dropped a function's layout (TG-150).
      style={{ marginTop: 8, flexShrink: 0 }}
    >
      {({ pressed }) => (
        <View
          testID="booking-request-button"
          style={{
            minHeight: 56,
            flexShrink: 0,
            borderRadius: 16,
            paddingHorizontal: 20,
            paddingVertical: 12,
            flexDirection: stacked ? 'column' : 'row',
            alignItems: 'center',
            justifyContent: price ? 'space-between' : 'center',
            gap: stacked ? 4 : 12,
            backgroundColor: quiet ? quiet.fill : pressed && !off ? colors.primary[600] : colors.primary[500],
          }}
        >
          {loading ? <ActivityIndicator color={INK} size="small" /> : null}
          <Text
            testID="booking-request-label"
            numberOfLines={stacked ? undefined : 1}
            adjustsFontSizeToFit={!stacked}
            minimumFontScale={0.75}
            style={{ maxWidth: '100%', flexShrink: 1, color: ink, fontSize: 17, fontWeight: '700', textAlign: stacked || !price ? 'center' : 'left' }}
          >
            {label}
          </Text>
          {price ? (
            <Text testID="booking-request-price" numberOfLines={stacked ? undefined : 1} style={{ maxWidth: '100%', flexShrink: 0, color: ink, fontSize: 17, fontWeight: '800', textAlign: 'center' }}>
              {price}
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}
