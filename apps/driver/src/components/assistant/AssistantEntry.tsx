// The ways to La Piquera from the other screens. The caller asks useAssistantEntry() whether it is
// open and draws nothing until it is.
import React from 'react';
import { Image, Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { ASSISTANT_CHARACTERS, type MapThemeName } from '@tricigo/utils';
import type { AssistantCharacter } from '@tricigo/types';
import { MAP_BUTTON_SURFACE, MAP_EDGE } from '@/components/MapRoundButton';
import { useHomeMapCovers, type HomeMapSizes } from '@/stores/homeSheet.store';
import { HOME_ASSISTANT_H, homeAssistantBottom } from '@/utils/homeSheet';
import { STREET } from './looks';
import { CharacterFace, usePalette } from './parts';

/** The router keeps whoever is not approved inside the registration: it has its own door. */
const open = (registering?: boolean) => router.push(registering ? '/onboarding/assistant' : '/assistant');

/** Before the first time nobody is chosen: the face is Pancho's and the text names no one. */
function useWho(character: AssistantCharacter | null) {
  const { t } = useTranslation('driver');
  const chosen = ASSISTANT_CHARACTERS.find((one) => one.id === character);
  return { t, face: character ?? 'pancho', who: chosen ? t('assistant.entry_ask', { name: chosen.name }) : t('assistant.subtitle') };
}

/** A row with the face, for the screen where a doubt comes up. */
export function AssistantCard({ title, character, registering, dark, style }: {
  title: string;
  character: AssistantCharacter | null;
  registering?: boolean;
  /** Over the dark pages of the registration. */
  dark?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { face, who } = useWho(character);
  const palette = usePalette();
  const ink = dark ? '#FFFFFF' : palette.ink.primary;
  return (
    <Pressable testID="assistant-entry" onPress={() => open(registering)} accessibilityRole="button" accessibilityLabel={`${title} ${who}`} style={style}>
      <View style={{ minHeight: 68, borderRadius: 18, borderWidth: 1, padding: 11, gap: 12, flexDirection: 'row', alignItems: 'center', backgroundColor: dark ? 'rgba(255,255,255,0.08)' : palette.bg.elev1, borderColor: dark ? 'rgba(255,255,255,0.18)' : palette.line }}>
        <CharacterFace character={face} size={46} />
        <View style={{ flex: 1 }}>
          <Text variant="body" style={{ color: ink, fontWeight: '700' }}>{title}</Text>
          <Text variant="bodySmall" style={{ color: dark ? 'rgba(255,255,255,0.78)' : palette.ink.secondary }}>{who}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={ink} />
      </View>
    </Pressable>
  );
}

/**
 * Over the map of the home, on the left: the right edge has the map's own buttons, and it looks like them. It follows
 * the sheet as the logo of the map does (TG-8), and gives way when there is no room for both.
 */
export function AssistantPill({ character, theme, recenterBottom, recenterSide, ...map }: HomeMapSizes & {
  character: AssistantCharacter | null;
  theme: MapThemeName;
  recenterBottom: number;
  recenterSide: 'left' | 'right';
}) {
  const { t, face, who } = useWho(character);
  const bottom = homeAssistantBottom({ covers: useHomeMapCovers(map), containerH: map.screenHeight, recenterBottom, recenterSide });
  if (bottom === null) return null;
  const { fill, border, ink } = MAP_BUTTON_SURFACE[theme];
  return (
    <Pressable testID="assistant-entry" onPress={() => open()} accessibilityRole="button" accessibilityLabel={`${t('assistant.entry_home')} ${who}`} style={{ position: 'absolute', left: MAP_EDGE, bottom }}>
      {({ pressed }) => (
        <View style={{ minHeight: HOME_ASSISTANT_H, borderRadius: HOME_ASSISTANT_H / 2, borderWidth: 1, paddingLeft: 6, paddingRight: 16, gap: 9, flexDirection: 'row', alignItems: 'center', backgroundColor: fill, borderColor: border, opacity: pressed ? 0.7 : 1, elevation: 4, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } }}>
          <CharacterFace character={face} size={40} round />
          <Text variant="body" style={{ color: ink, fontWeight: '700' }}>{t('assistant.entry_home')}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** In the header of the registration, next to the language. */
export function AssistantHeaderButton({ character }: { character: AssistantCharacter | null }) {
  const { t, face, who } = useWho(character);
  return (
    <Pressable testID="assistant-entry" onPress={() => open(true)} accessibilityRole="button" accessibilityLabel={`${t('assistant.entry_register')} ${who}`} hitSlop={6}>
      <View style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: '#FF4D00', alignItems: 'center', justifyContent: 'center' }}>
        <CharacterFace character={face} size={34} round />
      </View>
    </Pressable>
  );
}

/** In Help: the street with the four. */
export function AssistantStreetCard({ style }: { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  return (
    <Pressable testID="assistant-entry" onPress={() => open()} accessibilityRole="button" accessibilityLabel={`${t('assistant.title')} ${t('assistant.subtitle')}`} style={style}>
      <View style={{ borderRadius: 20, overflow: 'hidden', borderWidth: 1, backgroundColor: palette.bg.elev1, borderColor: palette.line }}>
        {/* The whole width: they stand from one end to the other. The box gives the size: under the style of a
            picture React Native puts the pixels of its file, and without a height only Pancho was in sight. */}
        <View style={{ width: '100%', aspectRatio: STREET.ratio, backgroundColor: '#E9D5B7' }}>
          <Image source={STREET.source} fadeDuration={0} style={{ width: '100%', height: '100%' }} />
        </View>
        <View style={{ padding: 14, gap: 12, flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Text variant="body" style={{ color: palette.ink.primary, fontWeight: '700' }}>{t('assistant.title')}</Text>
            <Text variant="bodySmall" style={{ color: palette.ink.secondary }}>{t('assistant.subtitle')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={palette.ink.primary} />
        </View>
      </View>
    </Pressable>
  );
}
