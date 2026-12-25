import React from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';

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
            backgroundColor: quiet ? quiet.fill : pressed && !off ? colors.primary[600] : colors.primary[500],
          }}
        >
          {loading ? <ActivityIndicator color={INK} size="small" /> : null}
          <Text
            testID="booking-request-label"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={{ flexShrink: 1, color: ink, fontSize: 17, fontWeight: '700', textAlign: price ? 'left' : 'center' }}
          >
            {label}
          </Text>
          {price ? (
            <Text testID="booking-request-price" numberOfLines={1} style={{ flexShrink: 0, color: ink, fontSize: 17, fontWeight: '800' }}>
              {price}
            </Text>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}
