import React from 'react';
import { View, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { IconTile, type IconTone } from '@tricigo/ui/IconTile';
import { Text } from '@tricigo/ui/Text';
import { useTokens } from '@/hooks/useTokens';

export interface ProfileRowProps {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  /**
   * The icon box's tone, as in MenuRow: `success`, `warning` and `error` keep
   * their colour, any other is the brand orange (IconTile, TG-104 D26).
   */
  iconBg?: IconTone;
  /** The tone as a hex, for the rows not moved to `iconBg` yet (Settings). Same rule. */
  tint?: string;
  subtitle?: string;
  /** Right slot (e.g. a Switch). Overrides the default value/chevron. */
  right?: React.ReactNode;
  /** Muted value text shown before the chevron (e.g. current language). */
  value?: string;
  onPress?: () => void;
  /** Drop the bottom hairline divider (last row in a card). */
  isLast?: boolean;
  /** Red icon-box + red label (e.g. delete account, logout). */
  destructive?: boolean;
  disabled?: boolean;
}

// The value keeps a gap from the label and never takes more than ~half the row.
export const VALUE_SLOT = { flexDirection: 'row', alignItems: 'center', marginLeft: 12, maxWidth: '45%' } as const;

const TINT_TONES: Record<string, IconTone> = { '#22C55E': 'success', '#F59E0B': 'warning', '#EF4444': 'error' };

/**
 * Cuban Modern menu row: the shared icon box (IconTile) + label (+ optional subtitle)
 * + right slot (value/chevron or custom). Mirrors the driver profile rows.
 * Designed to live inside a `ProfileSection` card.
 */
export function ProfileRow({
  icon,
  label,
  iconBg,
  tint,
  subtitle,
  right,
  value,
  onPress,
  isLast = false,
  destructive = false,
  disabled = false,
}: ProfileRowProps) {
  const tokens = useTokens();
  const tone = iconBg ?? TINT_TONES[tint?.toUpperCase() ?? ''] ?? 'primary';
  const labelColor = destructive ? colors.error.DEFAULT : tokens.ink.primary;
  // Side by side on a 320 dp phone with the text at 200 %, the label broke inside a word and the value was cut.
  const { width, fontScale } = useWindowDimensions();
  const valueBelow = width / fontScale < 200;

  const body = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 14,
        paddingHorizontal: 14,
        borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
        borderBottomColor: tokens.line,
      }}
    >
      <View style={{ marginRight: 14 }}>
        <IconTile icon={icon} tone={tone} destructive={destructive} />
      </View>
      <View style={{ flex: 1 }}>
        {/* TG-336: the label wraps instead of truncating ("Método de pago predeter..." at 360 dp). */}
        <Text style={{ color: labelColor, fontSize: 15, fontWeight: '500' }}>{label}</Text>
        {subtitle ? (
          <Text style={{ color: tokens.ink.secondary, fontSize: 12, marginTop: 2 }}>{subtitle}</Text>
        ) : null}
        {value && right === undefined && valueBelow ? (
          <Text style={{ color: tokens.ink.secondary, fontSize: 14, marginTop: 4 }}>{value}</Text>
        ) : null}
      </View>
      {right !== undefined ? (
        right
      ) : (
        <View style={VALUE_SLOT}>
          {value && !valueBelow ? (
            <Text numberOfLines={1} style={{ flexShrink: 1, color: tokens.ink.secondary, fontSize: 14, marginRight: 6 }}>{value}</Text>
          ) : null}
          {onPress ? <Ionicons name="chevron-forward" size={18} color={tokens.ink.subtle} /> : null}
        </View>
      )}
    </View>
  );

  if (!onPress) return body;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={subtitle || undefined}
      accessibilityValue={right === undefined && value ? { text: value } : undefined}
      style={({ pressed }) => [
        pressed && { opacity: 0.65, backgroundColor: tokens.bg.elev2 },
        disabled && { opacity: 0.5 },
      ]}
    >
      {body}
    </Pressable>
  );
}
