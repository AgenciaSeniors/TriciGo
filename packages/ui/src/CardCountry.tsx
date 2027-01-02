import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColorScheme } from 'nativewind';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { cardCountryName, searchCardCountries } from '@tricigo/utils/cardCountry';
import { Button } from './Button';
import { Input } from './Input';
import { PlainText as NativeText } from './PlainText';
import { Text } from './Text';

/** More than these do not fit above the keyboard: typing one more letter is faster than scrolling. */
const MAX_RESULTS = 8;

function useDark(variant: 'light' | 'dark' | undefined): boolean {
  const { colorScheme } = useColorScheme();
  return variant ? variant === 'dark' : colorScheme === 'dark';
}

export interface CardCountryFieldProps {
  /** ISO alpha-2, or null while nobody chose and the phone does not say one. */
  value: string | null;
  /** The screen opens a CardCountryPicker, in a sheet or in the place of its form. */
  onPress: () => void;
  error?: string | null;
  disabled?: boolean;
  /** For a screen that is always dark (the driver's recharge). Without it, the theme's. */
  variant?: 'light' | 'dark';
}

/**
 * "País de la tarjeta" (TG-491), above the button that pays: the country NETOPIA is told. It starts
 * with the one of the phone of the account and says it, because the card can be from another one.
 */
export function CardCountryField({ value, onPress, error, disabled = false, variant }: CardCountryFieldProps) {
  const { t, i18n } = useTranslation('common');
  const isDark = useDark(variant);
  const name = cardCountryName(value, i18n.language);
  const shown = name || t('wallet.card_country_choose');
  const borderColor = error ? 'border-error' : isDark ? 'border-neutral-600' : 'border-neutral-200';
  return (
    <View className="mb-4">
      <NativeText className={`text-sm font-medium ${isDark ? 'text-neutral-300' : 'text-neutral-700'} mb-1.5`}>
        {t('wallet.card_country')}
      </NativeText>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        accessibilityLabel={`${t('wallet.card_country')}: ${shown}`}
        accessibilityHint={error || t('wallet.card_country_change')}
        style={{ minHeight: 48 }}
      >
        <View className={`flex-row items-center border rounded-lg px-3 py-3 ${isDark ? 'bg-cuban-dark-elev1' : 'bg-white'} ${borderColor}`}>
          <NativeText className={`flex-1 text-base ${isDark ? 'text-white' : 'text-neutral-900'}`}>{shown}</NativeText>
          <Ionicons name="chevron-down" size={18} color={isDark ? '#A3B1BF' : '#525252'} />
        </View>
      </Pressable>
      {error ? (
        <NativeText accessibilityLiveRegion="polite" className={`text-xs ${isDark ? 'text-red-300' : 'text-error-dark'} mt-1`}>{error}</NativeText>
      ) : (
        <NativeText className={`text-xs ${isDark ? 'text-neutral-400' : 'text-cuban-ink-3'} mt-1`}>{t('wallet.card_country_hint')}</NativeText>
      )}
    </View>
  );
}

export interface CardCountryPickerProps {
  value: string | null;
  onChoose: (code: string) => void;
  onCancel: () => void;
  variant?: 'light' | 'dark';
}

/** The common countries, and any other by typing its name. Not a sheet itself: the rider's recharge
 *  is one already, and shows it in the place of the form (a Modal inside a Modal is not safe on iOS). */
export function CardCountryPicker({ value, onChoose, onCancel, variant }: CardCountryPickerProps) {
  const { t, i18n } = useTranslation('common');
  const isDark = useDark(variant);
  const [typed, setTyped] = useState('');
  const found = searchCardCountries(typed, i18n.language);
  const note = found.length === 0 ? t('wallet.card_country_none')
    : !typed.trim() ? t('wallet.card_country_others')
    : found.length > MAX_RESULTS ? t('wallet.card_country_more')
    : null;
  const lineColor = isDark ? 'border-white/[0.12]' : 'border-neutral-200';
  return (
    <View>
      <Text variant="h4" color={isDark ? 'inverse' : 'primary'} accessibilityRole="header" className="mb-3">
        {t('wallet.card_country')}
      </Text>
      {/* A label and not a placeholder: that one is cut to one line, and at 200 % half of it was gone. */}
      <Input
        label={t('wallet.card_country_search')}
        value={typed}
        onChangeText={setTyped}
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="search"
        variant={isDark ? 'dark' : 'light'}
        className="mb-2"
      />
      {found.slice(0, MAX_RESULTS).map(({ code, name }) => {
        const selected = code === value;
        return (
          <Pressable
            key={code}
            onPress={() => onChoose(code)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={name}
            style={{ minHeight: 48, justifyContent: 'center' }}
          >
            <View className={`flex-row items-center border-b py-3 px-1 ${lineColor}`}>
              <NativeText className={`flex-1 text-base ${selected ? 'font-bold' : ''} ${isDark ? 'text-white' : 'text-neutral-900'}`}>{name}</NativeText>
              {selected ? <Ionicons name="checkmark" size={20} color={isDark ? '#FFFFFF' : colors.neutral[900]} /> : null}
            </View>
          </Pressable>
        );
      })}
      {note ? (
        <NativeText accessibilityLiveRegion="polite" className={`text-sm mt-3 ${isDark ? 'text-neutral-300' : 'text-neutral-700'}`}>{note}</NativeText>
      ) : null}
      <Button title={t('cancel')} variant="ghost" size="md" fullWidth forceDark={isDark} onPress={onCancel} className="mt-3" />
    </View>
  );
}
