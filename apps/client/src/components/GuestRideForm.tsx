import React, { useEffect, useId } from 'react';
import { Pressable, TextInput, View, type TextInputProps } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import { Text } from '@tricigo/ui/Text';
import { useTokens } from '@/hooks/useTokens';
import { allowsGuestRide, type GuestRideContact } from '@tricigo/utils';
import { useThemeStore } from '@/stores/theme.store';
import { useRideStore } from '@/stores/ride.store';

export function NativeGuestRideForm() {
  const draft = useRideStore((state) => state.draft);
  const enabled = useRideStore((state) => state.guestRidesEnabled);
  const required = useRideStore((state) => !!state.motoReplacement?.guestRequired);
  const setGuest = useRideStore((state) => state.setGuestContact);
  const eligible = enabled && allowsGuestRide({
    cargo: draft.serviceType === 'mensajeria' || draft.serviceType === 'triciclo_cargo',
    scheduled: !!draft.scheduledAt,
    shared: draft.serviceType === 'triciclo_basico' && draft.shareRide,
    corporate: !!draft.corporateAccountId,
    paymentMethod: draft.paymentMethod,
  });
  useEffect(() => { if (!required && !eligible && draft.guest) setGuest(null); }, [required, eligible, draft.guest, setGuest]);
  return required || eligible ? <GuestRideForm value={draft.guest} onChange={setGuest} required={required} /> : null;
}

export function GuestRideForm({ value, onChange, required = false }: {
  value: GuestRideContact | null;
  onChange: (guest: GuestRideContact | null) => void;
  required?: boolean;
}) {
  const { t } = useTranslation('rider');
  const tokens = useTokens();
  const isDark = useThemeStore((state) => state.resolvedScheme === 'dark');
  const selectedColor = isDark ? tokens.accent.orange : colors.link.onLight;
  const box = {
    minHeight: 44, borderRadius: 8, borderWidth: 1, padding: 10,
    borderColor: tokens.line, backgroundColor: tokens.bg.elev1,
  };
  // The dot of the chosen option tells it apart without color (TG-426). The
  // border takes its extra width from the padding, so nothing moves on a change.
  const option = (selected: boolean, label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
      style={{ ...box, flexDirection: 'row', alignItems: 'center', gap: 8, ...(selected && { borderColor: selectedColor, borderWidth: 2, padding: 9 }) }}>
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={18} color={selected ? selectedColor : tokens.ink.subtle} />
      <Text color="secondary" style={[{ flexShrink: 1 }, selected && { color: selectedColor }]}>{label}</Text>
    </Pressable>
  );
  // The border of the delivery fields: without a placeholder inside, an empty
  // field on the light sheet is only its outline.
  const field = {
    style: { ...box, borderColor: isDark ? tokens.line : colors.neutral[200], color: tokens.ink.primary },
    nameColor: tokens.ink.secondary,
  };
  return (
    <View style={{ paddingVertical: 10, gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {!required && option(!value, t('guest_ride.self'), () => onChange(null))}
        {option(!!value, t('guest_ride.guest'), () => { if (!value) onChange({ name: '', phone: '' }); })}
      </View>
      {value && <>
        <NamedField {...field} name={t('guest_ride.name')}
          value={value.name} onChangeText={(name) => onChange({ ...value, name })} />
        <NamedField {...field} name={t('guest_ride.phone')}
          keyboardType="phone-pad" value={value.phone} onChangeText={(phone) => onChange({ ...value, phone })} />
        <Text color="secondary">{t('guest_ride.payer')}</Text>
      </>}
    </View>
  );
}

/**
 * A field with its name above, as in the delivery form of the same sheet. As a
 * placeholder the name was cut with large text and gone once the rider typed.
 * Android reads the text of a filled field instead of its label, so the field
 * is linked to the name (TG-315).
 */
function NamedField({ name, nameColor, ...props }: TextInputProps & { name: string; nameColor: string }) {
  const nameId = useId();
  return (
    <View>
      <Text nativeID={nameId} variant="caption" style={{ color: nameColor, marginBottom: 2 }}>{name}</Text>
      <TextInput accessibilityLabel={name} accessibilityLabelledBy={nameId} {...props} />
    </View>
  );
}
