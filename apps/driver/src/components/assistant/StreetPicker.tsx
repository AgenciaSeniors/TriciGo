import React, { useEffect, useRef } from 'react';
import { Image, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { ScreenTitle } from '@tricigo/ui/ScreenTitle';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { SCREEN_GUTTER } from '@tricigo/theme';
import { ASSISTANT_CHARACTERS } from '@tricigo/utils';
import type { AssistantCharacter } from '@tricigo/types';
import { useMotionLevel } from '@tricigo/ui/motion';
import { LOOKS, STREET } from './looks';
import { CharacterFace, Choice, ON_ORANGE, ORANGE, SkyFade, usePalette } from './parts';

/** The picture is taller than its window: what shows is the street, not the sky. */
const ZOOM = 1.38;

/**
 * La Piquera: the four waiting in the street. Tap one, in the picture or in the row of faces, and
 * they come to you. The picture is for the eyes: a screen reader gets the row, which says the same.
 */
export function StreetPicker({ selected, height, onSelect, onTalk }: {
  selected: AssistantCharacter;
  height: number;
  onSelect: (character: AssistantCharacter) => void;
  onTalk: () => void;
}) {
  const { t } = useTranslation('driver');
  const palette = usePalette();
  const { width } = useWindowDimensions();
  const still = useMotionLevel() === 'basic';
  const scroll = useRef<ScrollView>(null);
  const street = height * ZOOM * STREET.ratio;
  const center = (character: AssistantCharacter) => {
    const [left, wide] = LOOKS[character].spot;
    return Math.min(Math.max((left + wide / 2) * street - width / 2, 0), Math.max(street - width, 0));
  };
  useEffect(() => {
    scroll.current?.scrollTo?.({ x: center(selected), animated: !still });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `center` only depends on the size
  }, [selected, street, width, still]);

  const chosen = ASSISTANT_CHARACTERS.find((character) => character.id === selected)!;
  const look = LOOKS[selected];
  return (
    <>
      <View style={{ height, overflow: 'hidden', backgroundColor: '#E9D5B7' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentOffset={{ x: center(selected), y: 0 }}>
          <View style={{ width: street, height }}>
            <Image source={STREET.source} fadeDuration={0} style={{ position: 'absolute', left: 0, top: -height * (ZOOM - 1), width: street, height: height * ZOOM }} />
            {ASSISTANT_CHARACTERS.map(({ id, name }) => (
              <Pressable
                key={id}
                testID={`assistant-street-${id}`}
                onPress={() => onSelect(id)}
                style={{ position: 'absolute', top: 0, bottom: 0, left: LOOKS[id].spot[0] * street, width: LOOKS[id].spot[1] * street, alignItems: 'center', justifyContent: 'flex-end' }}
              >
                <View style={{ marginBottom: 34, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 6, backgroundColor: id === selected ? ORANGE : '#FFFBF5' }}>
                  <Text variant="body" style={{ color: ON_ORANGE, fontWeight: '600' }}>{name}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </ScrollView>
        <SkyFade />
      </View>
      <ScrollView
        style={{ flex: 1, marginTop: -22, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: palette.bg.elev1 }}
        contentContainerStyle={{ flexGrow: 1, paddingVertical: 18, paddingHorizontal: SCREEN_GUTTER, gap: 14 }}
      >
        <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
          {ASSISTANT_CHARACTERS.map(({ id, name, place }) => (
            <Pressable
              key={id}
              testID={`assistant-face-${id}`}
              onPress={() => onSelect(id)}
              accessibilityRole="radio"
              accessibilityState={{ checked: id === selected }}
              aria-checked={id === selected}
              accessibilityLabel={t('assistant.picture_label', { name, vehicle: t(LOOKS[id].vehicleKey), place })}
              style={{ flex: 1 }}
            >
              <View style={{ alignItems: 'center', gap: 5 }}>
                <View style={{ borderRadius: 24, borderWidth: 3, padding: 2, borderColor: id === selected ? ORANGE : 'transparent' }}>
                  <CharacterFace character={id} size={Math.min((width - 2 * SCREEN_GUTTER - 24) / 4 - 10, 76)} />
                </View>
                {/* Four in a row: beyond this the name is cut. The one who is chosen has it in big letters below. */}
                <Text variant="bodySmall" numberOfLines={1} maxFontSizeMultiplier={1.25} style={{ color: palette.ink.primary, fontWeight: '600' }}>{name}</Text>
              </View>
            </Pressable>
          ))}
        </View>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10 }}>
            <ScreenTitle style={{ color: palette.ink.primary }}>{chosen.name}</ScreenTitle>
            <Text variant="bodySmall" style={{ color: palette.ink.secondary }}>{t(look.vehicleKey)} · {chosen.place}</Text>
          </View>
          <Text variant="body" style={{ color: palette.ink.primary }}>{t(look.lineKey)}</Text>
        </View>
        <View style={{ marginTop: 'auto', gap: 10 }}>
          <Choice primary title={t('assistant.talk_to', { name: chosen.name })} onPress={onTalk} testID="assistant-talk" />
          <Text variant="bodySmall" style={{ color: palette.ink.secondary, textAlign: 'center' }}>{t('assistant.automatic_note')}</Text>
        </View>
      </ScrollView>
    </>
  );
}
