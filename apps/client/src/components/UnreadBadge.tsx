import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { colors } from '@tricigo/theme';
import { Text } from '@tricigo/ui/Text';

/**
 * How much the count grows with the person's font size setting. The badge sits
 * on a 36 dp button: past this it would hide the bell. Its box grows with it, so
 * the number is never cut (P35).
 */
const MAX_SCALE = 1.3;

/** The unread count on the bell of the home header. Renders nothing at 0. */
export function UnreadBadge({ count, testID }: { count: number; testID?: string }) {
  const scale = Math.min(Math.max(useWindowDimensions().fontScale, 1), MAX_SCALE);
  if (count <= 0) return null;
  const height = Math.round(18 * scale);
  const grown = height - 18;
  return (
    // primary[700] (#BF3800), not accent.orange: the 10 px cream count
    // reaches 5.4:1 on it and only 3.2:1 on #FF4D00 (TG-84).
    <View
      testID={testID}
      style={{
        position: 'absolute',
        // What it grows goes up and to the side, not over the bell.
        top: -5 - grown,
        right: -5 - Math.min(grown, 2),
        minWidth: height,
        maxWidth: Math.round(28 * scale),
        height,
        paddingHorizontal: 3,
        borderRadius: height / 2,
        backgroundColor: colors.primary[700],
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={MAX_SCALE}
        style={{ fontFamily: 'BricolageGrotesque_700Bold', fontSize: 10, lineHeight: 12, color: '#FFFBF5' }}
      >
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  );
}
