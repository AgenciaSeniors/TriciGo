import React from 'react';
import { Platform, Switch as RNSwitch } from 'react-native';
import { colors } from '@tricigo/theme';

/**
 * The colours of every TriciGo switch: the brand orange track when on, a
 * neutral track when off, and a knob that stays visible in both states.
 *
 * Each screen used to colour its own system switch, and they drifted apart:
 * - With only `trackColor`, the knob takes the platform default when on:
 *   on Android the AppCompat accent (teal #009688), on web the same teal.
 *   `thumbColor` sets it on both platforms; web needs `activeThumbColor`.
 * - On iOS `trackColor.false` only paints the border of the off track;
 *   `ios_backgroundColor` paints the track itself.
 * - A `transform: [{ scale: 0.85 }]` on some rows (the rider's notification
 *   categories) left two switch widths in the same list.
 */
export const SWITCH_COLORS = {
  trackOn: colors.brand.orange,
  trackOff: colors.neutral[300],
  thumb: colors.brand.white,
  thumbOff: colors.neutral[600],
} as const;

export interface SwitchProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  /** What the switch turns on or off; the screen reader reads it. */
  accessibilityLabel: string;
  accessibilityHint?: string;
  testID?: string;
}

/**
 * The system switch at its system size, in the brand colours. It takes no
 * `style` on purpose: a width, a height or a scale is what made switches
 * look different from one row to the next.
 */
export function Switch({
  value,
  onValueChange,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: SwitchProps) {
  // react-native-web colours the "on" knob with `activeThumbColor`, a prop
  // React Native's types do not list.
  const webProps = Platform.OS === 'web' ? ({ activeThumbColor: SWITCH_COLORS.thumb } as object) : {};
  return (
    <RNSwitch
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      testID={testID}
      trackColor={{ false: SWITCH_COLORS.trackOff, true: SWITCH_COLORS.trackOn }}
      thumbColor={value ? SWITCH_COLORS.thumb : SWITCH_COLORS.thumbOff}
      ios_backgroundColor={SWITCH_COLORS.trackOff}
      {...webProps}
    />
  );
}
