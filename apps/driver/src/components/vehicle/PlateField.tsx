import React from 'react';
import { View, Pressable, type TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Input } from '@tricigo/ui/Input';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import type { VehicleType } from '@tricigo/types';
import { canHaveNoPlate } from '@/lib/vehiclePlate';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** The error under the plate: how to write it, and for a moto or triciclo the "no plate" box. */
export function plateErrorText(type: VehicleType | null | undefined, t: Translate): string {
  const base = t('onboarding.error_plate_invalid', {
    defaultValue: 'Escribe la chapa tal como aparece en la circulación.',
  });
  if (!canHaveNoPlate(type)) return base;
  return `${base} ${t('vehicles.plate_no_plate_hint', {
    defaultValue: 'Si no tiene chapa, marca «Mi vehículo no tiene chapa».',
  })}`;
}

export interface PlateFieldProps {
  type: VehicleType | null;
  plate: string;
  hasPlate: boolean;
  onChangePlate: (plate: string) => void;
  onChangeHasPlate: (hasPlate: boolean) => void;
  error?: string;
  variant: 'light' | 'dark';
  /** Lets a form move the focus here when the plate is the first error (TG-72). */
  inputRef?: React.Ref<TextInput>;
}

/**
 * 00740: the plate, written as on the circulación (no example to copy: drivers
 * copied "P123456"), and for a moto or a triciclo the box "Mi vehículo no tiene
 * chapa", which hides the field.
 */
export function PlateField({ type, plate, hasPlate, onChangePlate, onChangeHasPlate, error, variant, inputRef }: PlateFieldProps) {
  const { t } = useTranslation('driver');
  const noPlateAllowed = canHaveNoPlate(type);
  const showInput = hasPlate || !noPlateAllowed;
  const boxLabel = t('vehicles.no_plate_checkbox', { defaultValue: 'Mi vehículo no tiene chapa' });

  return (
    <View>
      {showInput ? (
        <Input
          ref={inputRef}
          label={t('onboarding.plate_number', { defaultValue: 'Chapa' })}
          value={plate}
          onChangeText={onChangePlate}
          autoCapitalize="characters"
          autoCorrect={false}
          hint={t('vehicles.plate_hint', { defaultValue: 'Escríbela tal como aparece en la circulación.' })}
          error={error}
          variant={variant}
        />
      ) : null}
      {noPlateAllowed ? (
        <Pressable
          onPress={() => onChangeHasPlate(!hasPlate)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: !hasPlate }}
          accessibilityLabel={boxLabel}
          hitSlop={6}
          style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16 }}
        >
          <Ionicons
            name={hasPlate ? 'square-outline' : 'checkbox'}
            size={22}
            color={hasPlate ? (variant === 'dark' ? '#A3A3A3' : '#737373') : colors.brand.orange}
          />
          <Text style={{ marginLeft: 8, fontSize: 14, color: variant === 'dark' ? '#D4D4D4' : '#404040' }}>{boxLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
