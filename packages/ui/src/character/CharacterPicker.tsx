import React, { useEffect, useRef } from 'react';
import { Image, Pressable, ScrollView, useWindowDimensions, View, type ImageSourcePropType } from 'react-native';
import { SCREEN_GUTTER } from '@tricigo/theme';
import { ScreenTitle } from '../ScreenTitle';
import { Text } from '../Text';
import { SHEET_OVER, SkyFade } from './CharacterStage';
import { ON_ORANGE, ORANGE } from './colors';
import { useMotionLevel } from '../motion/motionStore';

export interface PickerCharacter<Id extends string> {
  id: Id;
  name: string;
  face: ImageSourcePropType;
  /** Where they stand in the picture of the four: left and width, as fractions of its width. */
  spot: readonly [number, number];
  /** What a screen reader says of their face. */
  label: string;
  /** Under the name, and what they say of themselves. */
  about: string;
  line: string;
}

/**
 * The four waiting in the street. Tap one, in the picture or in the row of faces, and they come to you.
 * The picture is for the eyes: a screen reader gets the row, which says the same.
 */
export function CharacterPicker<Id extends string>({ characters, street, selected, height, colors, onSelect, children }: {
  characters: ReadonlyArray<PickerCharacter<Id>>;
  /** `zoom`: how much taller than its window the picture is. What stays out is the sky. */
  street: { source: ImageSourcePropType; ratio: number; zoom: number };
  selected: Id;
  height: number;
  colors: { sheet: string; ink: string; inkSoft: string };
  onSelect: (character: Id) => void;
  /** The button to go on, and what has to be said before. */
  children: React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const still = useMotionLevel() === 'basic';
  const scroll = useRef<ScrollView>(null);
  const long = height * street.zoom * street.ratio;
  const chosen = characters.find((character) => character.id === selected)!;
  const center = Math.min(Math.max((chosen.spot[0] + chosen.spot[1] / 2) * long - width / 2, 0), Math.max(long - width, 0));
  useEffect(() => {
    scroll.current?.scrollTo?.({ x: center, animated: !still });
  }, [center, still]);

  return (
    <>
      <View style={{ height, overflow: 'hidden', backgroundColor: '#E9D5B7' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentOffset={{ x: center, y: 0 }}>
          <View style={{ width: long, height }}>
            <Image source={street.source} fadeDuration={0} style={{ position: 'absolute', left: 0, top: -height * (street.zoom - 1), width: long, height: height * street.zoom }} />
            {characters.map(({ id, name, spot }) => (
              <Pressable
                key={id}
                testID={`assistant-street-${id}`}
                onPress={() => onSelect(id)}
                style={{ position: 'absolute', top: 0, bottom: 0, left: spot[0] * long, width: spot[1] * long, alignItems: 'center', justifyContent: 'flex-end' }}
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
        style={{ flex: 1, marginTop: -SHEET_OVER, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.sheet }}
        contentContainerStyle={{ flexGrow: 1, paddingVertical: 18, paddingHorizontal: SCREEN_GUTTER, gap: 14 }}
      >
        <View style={{ flexDirection: 'row', gap: 8 }} accessibilityRole="radiogroup">
          {characters.map(({ id, name, face, label }) => {
            const size = Math.min((width - 2 * SCREEN_GUTTER - 24) / 4 - 10, 76);
            return (
              <Pressable
                key={id}
                testID={`assistant-face-${id}`}
                onPress={() => onSelect(id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: id === selected }}
                aria-checked={id === selected}
                accessibilityLabel={label}
                style={{ flex: 1 }}
              >
                <View style={{ alignItems: 'center', gap: 5 }}>
                  <View style={{ borderRadius: 24, borderWidth: 3, padding: 2, borderColor: id === selected ? ORANGE : 'transparent' }}>
                    <Image source={face} fadeDuration={0} style={{ width: size, height: size, borderRadius: size * 0.3 }} accessible={false} />
                  </View>
                  {/* Four in a row: beyond this the name is cut. The one who is chosen has it in big letters below. */}
                  <Text variant="bodySmall" numberOfLines={1} maxFontSizeMultiplier={1.25} style={{ color: colors.ink, fontWeight: '600' }}>{name}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10 }}>
            <ScreenTitle style={{ color: colors.ink }}>{chosen.name}</ScreenTitle>
            <Text variant="bodySmall" style={{ color: colors.inkSoft }}>{chosen.about}</Text>
          </View>
          <Text variant="body" style={{ color: colors.ink }}>{chosen.line}</Text>
        </View>
        <View style={{ marginTop: 'auto', gap: 10 }}>{children}</View>
      </ScrollView>
    </>
  );
}
