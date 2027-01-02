// The small pieces that every state of La Piquera shares.
import React from 'react';
import { Image, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { HEADER_BACK_SIZE } from '@tricigo/ui/ScreenHeader';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { cubanDark, cubanLight, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import type { AssistantCharacter } from '@tricigo/types';
import { usePageScheme } from '@/hooks/usePageScheme';
import { LOOKS } from './looks';

/** Almost black on the brand orange: 5.9:1. White is 3.3:1. */
export const ON_ORANGE = '#1A1414';
export const ORANGE = '#FF4D00';

/** The outline of what can be tapped: 3:1 on the card, to be seen in the sun. The theme's `line` is 1.2:1. */
const EDGE = { light: 'rgba(26, 20, 20, 0.48)', dark: 'rgba(244, 240, 234, 0.42)' } as const;

export function usePalette() {
  const scheme = usePageScheme();
  return { ...(scheme === 'dark' ? cubanDark : cubanLight), edge: EDGE[scheme] };
}

/** The phone's clock and battery are read over roofs and trees: the sky gets lighter behind them. */
export function SkyFade() {
  const { top } = useSafeAreaInsets();
  return <LinearGradient pointerEvents="none" colors={['rgba(255, 251, 245, 0.86)', 'rgba(255, 251, 245, 0.62)', 'rgba(255, 251, 245, 0)']} locations={[0, 0.55, 1]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: top + 22 }} />;
}

export function CharacterFace({ character, size, round }: { character: AssistantCharacter; size: number; round?: boolean }) {
  return <Image source={LOOKS[character].pictures.face} fadeDuration={0} style={{ width: size, height: size, borderRadius: size * (round ? 0.5 : 0.3) }} accessible={false} />;
}

/** A full-width button: orange for the one thing to do, a line around it for the rest. */
export function Choice({ title, onPress, primary, arrow, icon, disabled, selected, testID }: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  /** Goes somewhere, or asks something. */
  arrow?: boolean;
  icon?: React.ReactNode;
  disabled?: boolean;
  selected?: boolean;
  testID?: string;
}) {
  const palette = usePalette();
  const color = disabled ? palette.ink.secondary : primary ? ON_ORANGE : palette.ink.primary;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled, ...(selected === undefined ? null : { selected }) }}
      android_ripple={{ color: 'rgba(128,96,64,0.18)' }}
      style={{ borderRadius: 14, overflow: 'hidden' }}
    >
      {({ pressed }) => (
        <View
          style={{
            minHeight: primary ? 54 : 50, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 10,
            flexDirection: 'row', alignItems: 'center', justifyContent: arrow ? 'space-between' : 'center',
            backgroundColor: disabled && primary ? palette.bg.elev2 : primary ? ORANGE : selected ? palette.bg.elev2 : 'transparent',
            borderColor: disabled && primary ? palette.bg.elev2 : primary ? ORANGE : selected ? palette.ink.primary : palette.edge,
            opacity: pressed ? 0.85 : 1,
          }}
        >
          {icon ? <View style={{ marginRight: 10 }}>{icon}</View> : null}
          <Text variant="body" style={{ color, fontWeight: '600', lineHeight: 21, flexShrink: 1, textAlign: arrow ? 'left' : 'center' }}>{title}</Text>
          {arrow ? <Ionicons name="chevron-forward" size={18} color={color} style={{ marginLeft: 8 }} /> : null}
        </View>
      )}
    </Pressable>
  );
}

/** The back button of the shared header (TG-104), with its shape and in its place, over the pictures that go up to the edge. */
export function BackButton({ onPress, onStage }: { onPress: () => void; onStage?: boolean }) {
  const { t } = useTranslation('common');
  const palette = usePalette();
  const { top } = useSafeAreaInsets();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t('back')} hitSlop={6} style={{ position: 'absolute', top: top + SCREEN_HEADER_TOP, left: SCREEN_GUTTER }}>
      <View style={{ width: HEADER_BACK_SIZE, height: HEADER_BACK_SIZE, borderRadius: HEADER_BACK_SIZE / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: onStage ? palette.bg.paper : palette.bg.elev2 }}>
        <Ionicons name="arrow-back" size={20} color={palette.ink.primary} />
      </View>
    </Pressable>
  );
}

/** A soft box for what the app says itself: figures, a ticket, the official text. */
export function SoftBox({ children, testID }: { children: React.ReactNode; testID?: string }) {
  const palette = usePalette();
  return <View testID={testID} style={{ borderRadius: 18, backgroundColor: palette.bg.elev2, padding: 14, gap: 8 }}>{children}</View>;
}

/** Label and value: side by side, or one under the other when they do not fit. */
export function Line({ label, value }: { label: string; value: string }) {
  const palette = usePalette();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 12 }}>
      <Text variant="bodySmall" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 21, flexShrink: 1 }}>{label}</Text>
      <Text variant="bodySmall" style={{ color: palette.ink.primary, fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 }}>{value}</Text>
    </View>
  );
}
