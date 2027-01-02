/**
 * WeatherChip — compact location-aware weather widget for the home header.
 *
 * Renders as: [icon] 28° · Habana
 *
 * Hides itself when no temperature data is available (no "--°" placeholder).
 * City name truncates at ~14 chars to fit in the header next to other actions,
 * and goes away with large text: there it had no room and the chip ended on top
 * of the button beside it (P35). A screen reader still says it.
 */
import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { PlainText as RNText } from './PlainText';
import { Ionicons } from '@expo/vector-icons';
import { cubanLight, cubanDark } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { isLargeText } from './largeText';

export interface WeatherChipProps {
  tempC: number;
  conditionCode: number;
  city: string | null;
  mode?: 'light' | 'dark';
  /** What a screen reader says. Defaults to the temperature and the city, in the app's language. */
  accessibilityLabel?: string;
}

function getIconName(code: number): keyof typeof Ionicons.glyphMap {
  if (code >= 200 && code <= 232) return 'thunderstorm';
  if (code >= 300 && code <= 321) return 'rainy-outline';
  if (code >= 500 && code <= 531) return 'rainy';
  if (code >= 600 && code <= 622) return 'snow';
  if (code >= 701 && code <= 781) return 'cloudy-outline';
  if (code === 800) return 'sunny';
  if (code === 801) return 'partly-sunny';
  if (code >= 802 && code <= 804) return 'cloudy';
  return 'sunny';
}

export function WeatherChip({ tempC, conditionCode, city, mode = 'light', accessibilityLabel }: WeatherChipProps) {
  const { t } = useTranslation('common');
  const tokens = mode === 'dark' ? cubanDark : cubanLight;
  const iconName = getIconName(conditionCode);
  const { fontScale } = useWindowDimensions();

  return (
    <View
      style={{
        // TG-336: in a tight header the chip shrinks (the city truncates)
        // instead of pushing its neighbours off the screen.
        flexShrink: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 999,
        backgroundColor: tokens.bg.elev1,
        borderWidth: 1,
        borderColor: tokens.line,
      }}
      accessibilityLabel={
        accessibilityLabel ??
        (city
          ? t('ui.weather_chip.a11y_city', { defaultValue: '{{temp}} grados, {{city}}', temp: Math.round(tempC), city })
          : t('ui.weather_chip.a11y', { defaultValue: '{{temp}} grados', temp: Math.round(tempC) }))
      }
    >
      <Ionicons name={iconName} size={14} color={tokens.accent.warm} />
      <RNText
        style={{
          fontFamily: 'JetBrainsMono_500Medium',
          fontSize: 12,
          color: tokens.ink.primary,
          lineHeight: 14,
        }}
      >
        {Math.round(tempC)}°
      </RNText>
      {city && !isLargeText(fontScale) && (
        <>
          <RNText
            style={{
              fontFamily: 'JetBrainsMono_500Medium',
              fontSize: 12,
              color: tokens.ink.subtle,
              lineHeight: 14,
            }}
          >
            ·
          </RNText>
          <RNText
            style={{
              fontFamily: 'Inter_500Medium',
              fontSize: 12,
              color: tokens.ink.secondary,
              maxWidth: 90,
              flexShrink: 1,
              lineHeight: 14,
            }}
            numberOfLines={1}
          >
            {city}
          </RNText>
        </>
      )}
    </View>
  );
}
