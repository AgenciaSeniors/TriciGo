import React, { useEffect } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Text } from '@tricigo/ui/Text';
import { useTokens } from '@/hooks/useTokens';
import { allowsGuestRide, type GuestRideContact } from '@tricigo/utils';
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
  const inputStyle = {
    color: tokens.ink.primary, backgroundColor: tokens.bg.elev1,
    borderColor: tokens.line, borderWidth: 1, borderRadius: 8, padding: 10,
  };
  return (
    <View style={{ paddingVertical: 10, gap: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {!required && <Pressable accessibilityRole="button" accessibilityState={{ selected: !value }}
          onPress={() => onChange(null)} style={inputStyle}>
          <Text color={value ? 'secondary' : 'accent'}>{t('guest_ride.self')}</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" accessibilityState={{ selected: !!value }}
          onPress={() => { if (!value) onChange({ name: '', phone: '' }); }} style={inputStyle}>
          <Text color={value ? 'accent' : 'secondary'}>{t('guest_ride.guest')}</Text>
        </Pressable>
      </View>
      {value && <>
        <TextInput style={inputStyle} accessibilityLabel={t('guest_ride.name')}
          placeholderTextColor={tokens.ink.subtle} placeholder={t('guest_ride.name')}
          value={value.name} onChangeText={(name) => onChange({ ...value, name })} />
        <TextInput style={inputStyle} accessibilityLabel={t('guest_ride.phone')}
          placeholderTextColor={tokens.ink.subtle} placeholder={t('guest_ride.phone')}
          keyboardType="phone-pad" value={value.phone} onChangeText={(phone) => onChange({ ...value, phone })} />
        <Text color="secondary">{t('guest_ride.payer')}</Text>
      </>}
    </View>
  );
}
