import React from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { HEADER_BACK_SIZE } from '../ScreenHeader';

/** Over the pictures, which go up to the edge: the back button of the shared header (TG-104) with its shape and in its
 *  place, and the one of the voice in front of it. */
export function StageButton({ icon, label, side = 'left', colors, onPress }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  side?: 'left' | 'right';
  colors: { face: string; ink: string };
  onPress: () => void;
}) {
  const { top } = useSafeAreaInsets();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={{ position: 'absolute', top: top + SCREEN_HEADER_TOP, [side]: SCREEN_GUTTER }}>
      <View style={{ width: HEADER_BACK_SIZE, height: HEADER_BACK_SIZE, borderRadius: HEADER_BACK_SIZE / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.face }}>
        <Ionicons name={icon} size={20} color={colors.ink} />
      </View>
    </Pressable>
  );
}
