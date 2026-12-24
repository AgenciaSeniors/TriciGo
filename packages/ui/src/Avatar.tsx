import React, { useState } from 'react';
import { View, Pressable, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { getInitials } from '@tricigo/utils';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { useColorScheme } from 'nativewind';
import { Text } from './Text';
import { useTranslation } from '@tricigo/i18n';

const AVATAR_BLURHASH = 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH';

export interface AvatarProps {
  /** Image URI (Supabase Storage public URL) */
  uri?: string | null;
  /** Size in pixels (default 48) */
  size?: number;
  /** User name for initials fallback */
  name?: string;
  /** Callback when avatar is pressed */
  onPress?: () => void;
  /** Show camera badge for edit mode */
  showEditBadge?: boolean;
  /** Show loading spinner overlay */
  loading?: boolean;
  /**
   * Hide it from screen readers, for a card that already shows the name
   * next to it (otherwise the name is read twice).
   */
  decorative?: boolean;
}

/** Background behind the initials: the brand orange, the same for everyone. */
export const AVATAR_INITIALS_BACKGROUND = colors.brand.orange;

/**
 * White on the brand orange is 3.33:1, which WCAG AA accepts only for large
 * text: 18.66 px and up in bold. Smaller initials (avatars under ~49 px) use
 * the brand black, 5.68:1 on the orange.
 */
const LARGE_BOLD_TEXT_PX = 18.66;

/**
 * Over the photo while a new one uploads: dark enough for the white spinner on
 * a white photo (4.7:1; it was 2.8:1 with 40 %), and the photo still shows.
 */
const UPLOADING_SCRIM = 'rgba(0,0,0,0.55)';

/** Font size and colour of the initials in an avatar of `size` px. */
export function avatarInitialsStyle(size: number): { fontSize: number; color: string } {
  const fontSize = Math.round(size * 0.38);
  return {
    fontSize,
    color: fontSize >= LARGE_BOLD_TEXT_PX ? colors.brand.white : colors.brand.black,
  };
}

export function Avatar({
  uri,
  size = 48,
  name,
  onPress,
  showEditBadge = false,
  loading = false,
  decorative = false,
}: AvatarProps) {
  const { t } = useTranslation('common');
  const { colorScheme } = useColorScheme();
  const palette = colorScheme === 'dark' ? cubanDark : cubanLight;
  const label = name
    ? t('ui.avatar.label_named', { defaultValue: 'Avatar de {{name}}', name })
    : t('ui.avatar.label', { defaultValue: 'Avatar del usuario' });
  const badgeSize = Math.max(20, Math.round(size * 0.35));
  // One rule for initials across the apps: the first letter of the first two
  // names ("María Pérez" → "MP", "María" → "M").
  const initials = name ? getInitials(name.trim().replace(/\s+/g, ' ')) : '';
  // A photo that cannot be loaded (no connection, a deleted file) left the
  // blurred placeholder there for good: the person's initials say more.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const photo = uri && uri !== failedUri ? uri : null;

  const content = (
    <>
      <View
        className="items-center justify-center"
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          backgroundColor: photo || !initials ? palette.bg.elev2 : AVATAR_INITIALS_BACKGROUND,
        }}
      >
        {photo ? (
          <Image
            source={{ uri: photo }}
            placeholder={{ blurhash: AVATAR_BLURHASH }}
            transition={200}
            style={{ width: size, height: size }}
            contentFit="cover"
            onError={() => setFailedUri(photo)}
          />
        ) : initials ? (
          <Text
            variant="label"
            style={{ ...avatarInitialsStyle(size), fontWeight: '700' }}
            // Initials are a decorative glyph in a fixed-size circle that can't
            // grow — like an icon, they must not scale with the OS text-size
            // setting, or at large accessibility scales the glyph outgrows the
            // circle (and its injected line box) and clips on iOS.
            allowFontScaling={false}
          >
            {initials}
          </Text>
        ) : (
          <Ionicons name="person-circle" size={size} color={palette.ink.subtle} />
        )}

        {/* Loading overlay */}
        {loading && (
          <View
            className="absolute inset-0 items-center justify-center rounded-full"
            style={{ backgroundColor: UPLOADING_SCRIM }}
          >
            <ActivityIndicator color={colors.brand.white} size="small" />
          </View>
        )}
      </View>

      {/* Edit badge */}
      {showEditBadge && (
        <View
          pointerEvents="none"
          className="items-center justify-center rounded-full"
          style={{
            position: 'absolute',
            width: badgeSize,
            height: badgeSize,
            bottom: 0,
            right: 0,
            backgroundColor: palette.bg.elev1,
            shadowColor: colors.brand.black,
            shadowOffset: { width: 0, height: 1 },
            shadowOpacity: 0.2,
            shadowRadius: 2,
            elevation: 3,
          }}
        >
          <Ionicons name="camera" size={Math.round(badgeSize * 0.6)} color={palette.ink.primary} />
        </View>
      )}
    </>
  );

  return (
    <View style={{ width: size, height: size }}>
      {onPress ? (
        <Pressable
          onPress={onPress}
          disabled={loading}
          accessibilityRole="imagebutton"
          accessibilityLabel={label}
          accessibilityState={{ disabled: loading }}
          aria-busy={loading}
          accessibilityHint={showEditBadge ? t('a11y.change_profile_photo', { defaultValue: 'Cambiar foto de perfil' }) : undefined}
        >
          {content}
        </Pressable>
      ) : decorative ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {content}
        </View>
      ) : (
        <View
          accessibilityRole="image"
          accessibilityLabel={label}
        >
          {content}
        </View>
      )}
    </View>
  );
}
