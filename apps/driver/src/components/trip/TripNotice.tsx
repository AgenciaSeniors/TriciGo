import type { ComponentProps } from 'react';
import { StyleSheet, View, useColorScheme, type StyleProp, type ViewStyle } from 'react-native';
import { PlainText as Text } from '@tricigo/ui/PlainText';
import { Ionicons } from '@expo/vector-icons';
import { cubanDark, cubanLight, midnightEmber } from '@tricigo/theme';

/** What the notice is painted on: the trip's dark sheets and cards, or Home's sheet, which follows the phone's theme. */
export type NoticeSurface = 'trip' | 'home';

interface TripNoticeProps {
  text: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  tone?: 'warning' | 'danger' | 'info';
  surface?: NoticeSurface;
  /** Something that needs the driver's attention now; without it, progress read politely. */
  alert?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * One line the driver has to read: a tinted box with an icon and a text in the colour of its surface.
 * A bare <Text> here is near black on navy (1.02:1 measured on a phone, TG-113).
 */
export function TripNotice({ text, icon = 'alert-circle-outline', tone = 'warning', surface = 'trip', alert = false, busy = false, style }: TripNoticeProps) {
  const isDark = useColorScheme() === 'dark';
  const ink = surface === 'trip' ? midnightEmber.map.text.primary : (isDark ? cubanDark : cubanLight).ink.primary;
  const accent = midnightEmber.state[tone];
  return (
    <View
      accessible
      accessibilityRole={alert ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      accessibilityLabel={text}
      accessibilityState={{ busy }}
      style={[styles.box, { backgroundColor: `${accent}1A`, borderColor: `${accent}4D` }, style]}
    >
      <Ionicons name={icon} size={18} color={accent} />
      <Text style={[styles.text, { color: ink }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: 12,
  },
  text: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', fontFamily: 'Inter' },
});
