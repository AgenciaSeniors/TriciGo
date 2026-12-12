import React from 'react';
import { View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { hasOwnCountryCode } from '@tricigo/utils';
import { Button } from './Button';
import { Text } from './Text';

export interface PhoneCountrySwitchProps {
  /** The text of the phone field. */
  phone: string;
  /** Called with the text the field starts from: "+" for another country, empty for a Cuban mobile. */
  onSwitch: (phone: string) => void;
  forceDark?: boolean;
}

/**
 * Under a phone field with a fixed "+53" (TG-130): switches it to a number with its
 * own country code, and back. The "+" is hard to find on a phone keypad. There is no
 * other state: the number is from abroad while the text starts with "+", and the
 * screen hides its "+53" then.
 */
export function PhoneCountrySwitch({ phone, onSwitch, forceDark = false }: PhoneCountrySwitchProps) {
  const { t } = useTranslation('common');
  const abroad = hasOwnCountryCode(phone);
  return (
    <View className="mb-1">
      {abroad ? (
        <Text variant="caption" color={forceDark ? 'inverse' : 'secondary'} className="mb-1">
          {t('auth.phone_abroad_hint')}
        </Text>
      ) : null}
      <Button
        title={t(abroad ? 'auth.phone_use_cuban' : 'auth.phone_use_abroad')}
        variant="ghost"
        size="sm"
        forceDark={forceDark}
        onPress={() => onSwitch(abroad ? '' : '+')}
        className="self-start -ml-4"
      />
    </View>
  );
}
