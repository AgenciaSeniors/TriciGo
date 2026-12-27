/**
 * AddContactSheet (driver) — parity port of the rider's
 * `apps/client/src/components/AddContactSheet.tsx`.
 *
 * Same backing service (`trustedContactService.addContact`) and same
 * validation (`isValidContactPhone`, MAX_CONTACTS=5 cap, duplicate-phone
 * detection via Postgres 23505). Themed with Midnight Ember tokens to
 * match the driver's screen palette.
 *
 * Closes the parity gap where the driver's trusted-contacts screen
 * had the "Agregar" CTA wired to a "Próximamente" toast.
 */
import React, { useState } from 'react';
import { View, Alert, ScrollView } from 'react-native';
import { Switch } from '@tricigo/ui/Switch';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Button } from '@tricigo/ui/Button';
import { useTranslation } from '@tricigo/i18n';
import { trustedContactService } from '@tricigo/api';
import { isValidContactPhone, normalizeContactPhone, triggerHaptic } from '@tricigo/utils';
import Toast from 'react-native-toast-message';
import type { TrustedContact } from '@tricigo/types';
import { signedInUserId, useAuthStore } from '@/stores/auth.store';

interface AddContactSheetProps {
  visible: boolean;
  onClose: () => void;
  userId: string;
  /** The contact as the server saved it. */
  onAdded: (contact: TrustedContact) => void;
}

export function AddContactSheet({ visible, onClose, userId, onAdded }: AddContactSheetProps) {
  const { t } = useTranslation('common');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState('');
  const [autoShare, setAutoShare] = useState(true);
  const [isEmergency, setIsEmergency] = useState(false);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setName('');
    setPhone('');
    setEmail('');
    setRelationship('');
    setAutoShare(true);
    setIsEmergency(false);
  };

  const handleSave = async () => {
    if (!name.trim() || !phone.trim()) return;
    if (!isValidContactPhone(phone)) {
      Alert.alert(t('error'), t('errors.contact_phone_invalid'));
      return;
    }
    // Email is optional; when provided it must be valid (trip updates go
    // to email instead of SMS). Empty = SMS fallback.
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      Alert.alert(t('error'), t('errors.invalid_email', { defaultValue: 'Correo inválido' }));
      return;
    }
    // TG-481: with another account signed in by now, what comes back is not theirs.
    const signedIn = () => signedInUserId(useAuthStore.getState()) === userId;
    setSaving(true);
    try {
      const added = await trustedContactService.addContact({
        user_id: userId,
        name: name.trim(),
        // E.164: D7 can't deliver raw local 8-digit numbers.
        phone: normalizeContactPhone(phone),
        email: email.trim(),
        relationship: relationship.trim(),
        auto_share: autoShare,
        is_emergency: isEmergency,
      });
      if (!signedIn()) return;
      resetForm();
      Toast.show({
        type: 'success',
        text1: t('trusted_contacts.contact_added', { defaultValue: 'Contacto agregado' }),
      });
      triggerHaptic('success');
      onAdded(added);
      onClose();
    } catch (err: unknown) {
      if (!signedIn()) return;
      const errObj = err as Record<string, unknown> | null;
      if (errObj?.code === 'MAX_CONTACTS') {
        Alert.alert(
          t('trusted_contacts.max_contacts'),
          t('trusted_contacts.max_reached'),
        );
      } else if (errObj?.code === '23505') {
        Alert.alert(t('error'), t('trusted_contacts.duplicate_phone'));
      } else {
        Alert.alert(t('error'), t('errors.contacts_load_failed'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet avoidKeyboard visible={visible} onClose={onClose}>
      {/* TG-211: the sheet caps its height at 88 %, so in a short window the
          form scrolls inside it. flexGrow 0 keeps a small form at its own
          height; flexShrink 1 lets it shrink to the cap and scroll. */}
      <ScrollView
        style={{ flexGrow: 0, flexShrink: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="h4" className="mb-4">
          {t('trusted_contacts.add_contact')}
        </Text>

        <Input
          label={t('trusted_contacts.name')}
          value={name}
          onChangeText={setName}
          placeholder="Juan Pérez"
        />
        <Input
          label={t('trusted_contacts.phone')}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          placeholder={t('contact_sheet.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
          hint={t('trusted_contacts.phone_abroad_hint')}
        />
        <Input
          label={t('trusted_contacts.email_optional', { defaultValue: 'Correo (opcional)' })}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          placeholder={t('contact_sheet.email_placeholder', { defaultValue: 'ejemplo@correo.com' })}
        />
        <Input
          label={t('trusted_contacts.relationship')}
          value={relationship}
          onChangeText={setRelationship}
          placeholder={t('web.relationship_placeholder', { defaultValue: 'Familiar, Amigo...' })}
        />

        <View className="flex-row items-center justify-between py-3">
          <View className="flex-1 mr-3">
            <Text variant="body">{t('trusted_contacts.auto_share')}</Text>
            <Text variant="caption" color="secondary">
              {t('trusted_contacts.auto_share_desc_driver')}
            </Text>
          </View>
          <Switch
            value={autoShare}
            accessibilityLabel={t('trusted_contacts.auto_share')}
            onValueChange={setAutoShare}
          />
        </View>

        <View className="flex-row items-center justify-between py-3 mb-4">
          <View className="flex-1 mr-3">
            <Text variant="body">{t('trusted_contacts.is_emergency')}</Text>
            <Text variant="caption" color="secondary">
              {t('trusted_contacts.emergency_desc')}
            </Text>
          </View>
          <Switch
            value={isEmergency}
            accessibilityLabel={t('trusted_contacts.is_emergency')}
            onValueChange={setIsEmergency}
          />
        </View>

        <Button
          title={t('save')}
          onPress={handleSave}
          loading={saving}
          fullWidth
          size="lg"
          disabled={!name.trim() || !phone.trim()}
          disabledReason={[
            !name.trim() && t('trusted_contacts.name_required'),
            !phone.trim() && t('trusted_contacts.phone_required'),
          ].filter(Boolean).join(' ')}
        />
      </ScrollView>
    </BottomSheet>
  );
}
