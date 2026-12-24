import React from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BRAND_TOAST_COLORS } from '@tricigo/ui/BrandToast';
import { Text } from '@tricigo/ui/Text';
import { colors } from '@tricigo/theme';

/**
 * How the passenger app says that there is no connection (TG-438): the brand's
 * notice surface, the one of the toasts and the arrival banner (TG-103). Trici
 * Black in the light and in the dark theme, with a Go Orange leading bar and
 * icon and white text. The contrasts are on that black: white 18.9:1, the
 * detail 7.5:1, orange 5.7:1.
 */
export const NOTICE_COLORS = {
  surface: BRAND_TOAST_COLORS.surface,
  accent: BRAND_TOAST_COLORS.accent.info,
  title: BRAND_TOAST_COLORS.title,
  detail: BRAND_TOAST_COLORS.message,
  track: colors.neutral[800],
} as const;

/** The leading bar. It takes its width from the left padding, so the text lines up with the screen. */
export const NOTICE_EDGE = 4;

/** The icon of a notice, and of each queued action. */
export const NOTICE_ICON = 18;

interface ConnectionNoticeProps {
  text: string;
  /** What the person can do about it, as a button of the notice. */
  action?: { label: string; onPress: () => void };
}

/** The notice inside a screen, next to what it talks about. The one at the top of the app is OfflineBanner. */
export function ConnectionNotice({ text, action }: ConnectionNoticeProps) {
  return (
    <View
      testID="connection-notice"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        // With large text the button goes below the words instead of squeezing them. On a phone the least
        // width of the words breaks the row: React Native takes their basis as 0.
        flexWrap: 'wrap',
        alignItems: 'center',
        backgroundColor: NOTICE_COLORS.surface,
        borderRadius: 12,
        borderLeftWidth: NOTICE_EDGE,
        borderLeftColor: NOTICE_COLORS.accent,
        paddingLeft: 12,
        paddingRight: 4,
        paddingVertical: action ? 0 : 12,
      }}
    >
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 180, minWidth: 180, flexDirection: 'row', alignItems: 'center', paddingVertical: action ? 10 : 0, paddingRight: 8 }}>
        <Ionicons name="cloud-offline-outline" size={NOTICE_ICON} color={NOTICE_COLORS.accent} />
        <Text variant="bodySmall" style={{ color: NOTICE_COLORS.title, flex: 1, marginLeft: 8 }}>
          {text}
        </Text>
      </View>
      {action && (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 12, marginLeft: 'auto', alignItems: 'center', justifyContent: 'center' }}
        >
          <Text variant="label" style={{ color: NOTICE_COLORS.accent, fontWeight: '600' }}>
            {action.label}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
