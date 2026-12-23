import React, { type ComponentProps } from 'react';
import { View } from 'react-native';
import { useColorScheme } from 'nativewind';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { Button } from './Button';
import { colors, cubanDark } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  icon?: ComponentProps<typeof Ionicons>['name'];
  onRetry?: () => void;
  retryLabel?: string;
  /** A retry is pending: the button shows a spinner and ignores taps. */
  retrying?: boolean;
  className?: string;
  /** Force dark background mode (light text on dark bg) */
  forceDark?: boolean;
}

export function ErrorState({
  title: titleProp,
  description: descriptionProp,
  icon = 'alert-circle-outline',
  onRetry,
  retryLabel: retryLabelProp,
  retrying = false,
  className,
  forceDark = false,
}: ErrorStateProps) {
  const { t } = useTranslation('common');
  const title = titleProp ?? t('ui.error_state.title', { defaultValue: 'Algo salió mal' });
  const description =
    descriptionProp ?? t('ui.error_state.description', { defaultValue: 'No se pudo cargar la información. Intenta de nuevo.' });
  const retryLabel = retryLabelProp ?? t('retry', { defaultValue: 'Reintentar' });
  const { colorScheme } = useColorScheme();
  const isDark = forceDark || colorScheme === 'dark';

  return (
    // Like flex-1, but the basis is the content. With flex-1 (basis 0) inside a
    // parent with automatic height, Yoga gave the texts a height of 0 and the icon
    // overflowed onto the header above. It still shrinks: in the chat, with the
    // keyboard open on a small phone, the input bar below must stay on screen.
    <View className={`items-center justify-center p-8 ${className ?? ''}`} style={{ flexGrow: 1, flexShrink: 1, flexBasis: 'auto' }}>
      {/* Double-ring error icon with subtle red glow */}
      <View
        className="items-center justify-center mb-5"
        style={{
          width: 88,
          height: 88,
          borderRadius: 44,
          backgroundColor: isDark ? 'rgba(239, 68, 68, 0.08)' : 'rgba(239, 68, 68, 0.06)',
        }}
      >
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.10)',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name={icon} size={30} color={isDark ? colors.error.DEFAULT : colors.error.dark} />
        </View>
      </View>
      <Text variant="h4" className="text-center mb-2" style={forceDark ? { color: cubanDark.ink.primary } : undefined}>
        {title}
      </Text>
      <Text
        variant="bodySmall"
        color="secondary"
        className="text-center mb-6 px-8 leading-relaxed"
        style={forceDark ? { color: cubanDark.ink.secondary } : undefined}
      >
        {description}
      </Text>
      {onRetry && (
        <Button
          title={retryLabel}
          variant="outline"
          size="md"
          forceDark={forceDark}
          loading={retrying}
          onPress={onRetry}
        />
      )}
    </View>
  );
}
