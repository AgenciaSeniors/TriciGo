// The small pieces that every state of La Piquera shares.
import React from 'react';
import { Image, Linking, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { ON_ORANGE, ORANGE, StageButton } from '@tricigo/ui/character';
import { useTranslation } from '@tricigo/i18n';
import { cubanDark, cubanLight } from '@tricigo/theme';
import type { AssistantCharacter } from '@tricigo/types';
import { usePageScheme } from '@/hooks/usePageScheme';
import { LOOKS } from './looks';

export { ON_ORANGE, ORANGE };

/** The outline of what can be tapped: 3:1 on the card, to be seen in the sun. The theme's `line` is 1.2:1. */
const EDGE = { light: 'rgba(26, 20, 20, 0.48)', dark: 'rgba(244, 240, 234, 0.42)' } as const;

export function usePalette() {
  const scheme = usePageScheme();
  return { ...(scheme === 'dark' ? cubanDark : cubanLight), edge: EDGE[scheme] };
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

/** The back button, over the pictures that go up to the edge. While they write there is no picture under it. */
export function BackButton({ onPress, onStage }: { onPress: () => void; onStage?: boolean }) {
  const { t } = useTranslation('common');
  const palette = usePalette();
  return <StageButton icon="arrow-back" label={t('back')} colors={{ face: onStage ? palette.bg.paper : palette.bg.elev2, ink: palette.ink.primary }} onPress={onPress} />;
}

/** To hear the greeting again, or to stop it. */
export function VoiceButton({ name, speaking, onPress }: { name: string; speaking: boolean; onPress: () => void }) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  return <StageButton side="right" icon={speaking ? 'stop' : 'volume-high'} label={speaking ? t('assistant.voice_stop') : t('assistant.voice_play', { name })} colors={{ face: palette.bg.paper, ink: palette.ink.primary }} onPress={onPress} />;
}

export const callPolice = () => { Linking.openURL('tel:106').catch(() => {}); };
/** No list of words has them all: the number is always on the screen, in small letters. */
export function Emergency() {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  return (
    <Pressable onPress={callPolice} accessibilityRole="button" testID="assistant-emergency">
      <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="call-outline" size={20} color={palette.ink.secondary} />
        <Text variant="bodySmall" style={{ color: palette.ink.secondary, fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 }}>{t('assistant.emergency')}</Text>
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
