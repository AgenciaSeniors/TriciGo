// ============================================================
// Brand toasts (TG-103) — the look of every react-native-toast-message toast in
// the passenger and the driver app. Each app passes `brandToastConfig` as the
// `config` of its root <Toast />.
//
// Without a config the library draws its own BaseToast: a white box with a light
// blue bar for info (#87CEFA, off the brand palette) and grey second line text.
// This keeps the 340 × 60 box where it fits (5 px leading bar, one line of text1 and
// one of text2 cut with "…", the whole toast is the touch target, no
// accessibility role) and changes the colours:
//
// - Surface: Trici Black (#111111) in light and in dark. White title (18.9:1),
//   neutral-400 message (7.5:1).
// - Leading bar and icon: Go Orange for success and info, neutral gray for
//   general errors; emergencies keep Go Orange. The accent gives the toast a
//   visible edge on dark screens.
// - Icon: success and info share the orange, so they are told apart by shape
//   (a check, an "i"), and an error has its own (an alert sign). The icon is
//   decoration: it is hidden from screen readers, which read text1 and text2 as
//   before.
//
// The icon takes the space the default left padding had, so the text keeps the
// same 285 px width at full size and a long text is cut at the same point.
// ============================================================

import React from 'react';
import {
  StyleSheet,
  TouchableOpacity,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { PlainText as Text } from './PlainText';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';

export type BrandToastKind = 'success' | 'info' | 'error' | 'emergency';

/** What react-native-toast-message hands to each entry of `config` (the part a toast uses). */
export interface BrandToastProps {
  text1?: string;
  text2?: string;
  text1Style?: StyleProp<TextStyle>;
  text2Style?: StyleProp<TextStyle>;
  onPress?: () => void;
}

export const BRAND_TOAST_COLORS = {
  surface: colors.brand.black,
  border: colors.border.default,
  title: colors.brand.white,
  message: colors.neutral[400],
  accent: {
    success: colors.brand.orange,
    info: colors.brand.orange,
    error: colors.neutral[500],
    emergency: colors.brand.orange,
  },
} as const;

export const BRAND_TOAST_ICONS: Record<BrandToastKind, keyof typeof Ionicons.glyphMap> = {
  success: 'checkmark-circle',
  info: 'information-circle',
  error: 'alert-circle',
  emergency: 'alert-circle',
};

export function BrandToast({
  kind,
  text1,
  text2,
  text1Style,
  text2Style,
  onPress,
}: BrandToastProps & { kind: BrandToastKind }) {
  const accent = BRAND_TOAST_COLORS.accent[kind];
  return (
    <TouchableOpacity
      testID={`brandToast-${kind}`}
      onPress={onPress}
      activeOpacity={1}
      style={[styles.base, { borderLeftColor: accent }]}
    >
      <View
        testID={`brandToast-${kind}-icon`}
        style={styles.icon}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Ionicons name={BRAND_TOAST_ICONS[kind]} size={ICON_SIZE} color={accent} />
      </View>
      <View style={styles.content}>
        {(text1?.length ?? 0) > 0 && (
          <Text style={[styles.text1, text1Style]} numberOfLines={TOAST_LINES} ellipsizeMode="tail">
            {text1}
          </Text>
        )}
        {(text2?.length ?? 0) > 0 && (
          <Text style={[styles.text2, text2Style]} numberOfLines={TOAST_LINES} ellipsizeMode="tail">
            {text2}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

/** `config` for the root <Toast /> of both apps: the types the apps use. */
export const brandToastConfig = {
  success: (props: BrandToastProps) => <BrandToast kind="success" {...props} />,
  info: (props: BrandToastProps) => <BrandToast kind="info" {...props} />,
  error: (props: BrandToastProps) => <BrandToast kind="error" {...props} />,
  emergency: (props: BrandToastProps) => <BrandToast kind="emergency" {...props} />,
};

// The library's BaseToast box (react-native-toast-message 2.3.3,
// BaseToast.styles.js): 340 × 60 (here, at least 60), radius 6, 5 px leading bar, 25 px padding on
// each side of the text. Here 12 + 18 (icon) + 8 replace the left 25, and a 1 px
// border plus 11 px of padding replace the right 25, so the text is
// 340 − 5 − 38 − 1 − 11 = 285 px wide, as it was. The 1 px border is the edge of
// the other three sides on a dark screen.
const ICON_SIZE = 18;
/** In one line, «No se pudo marcar la llegada. Inténtalo de nuevo.» lost its end. The box grows with them. */
const TOAST_LINES = 3;

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingVertical: 10,
    width: 340,
    maxWidth: '100%', // Keep the leading accent inside a narrow window (TG-349).
    borderRadius: 6,
    borderWidth: 1,
    borderColor: BRAND_TOAST_COLORS.border,
    borderLeftWidth: 5,
    backgroundColor: BRAND_TOAST_COLORS.surface,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 2,
  },
  icon: {
    marginLeft: 12,
    marginRight: 8,
  },
  content: {
    flex: 1,
    paddingRight: 11,
    justifyContent: 'center',
    alignItems: 'flex-start',
  },
  text1: {
    width: '100%',
    marginBottom: 2,
    fontSize: 12,
    fontWeight: 'bold',
    color: BRAND_TOAST_COLORS.title,
  },
  text2: {
    width: '100%',
    fontSize: 10,
    color: BRAND_TOAST_COLORS.message,
  },
});
