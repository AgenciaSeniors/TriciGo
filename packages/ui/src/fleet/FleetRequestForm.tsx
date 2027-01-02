// ============================================================
// TriciGo — Fleet registration form (Phase 4)
// The owner fills in the fleet, its vehicles and a repeatable list
// of drivers (min 1, max 30). Submitting creates corporate_account +
// driver_fleets + fleet_members in one go, once the checks in
// packages/utils/src/fleet/fleetRequestForm.ts pass.
// ============================================================

import React, { useState } from 'react';
import { View, Pressable, Alert, Platform, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage } from '@tricigo/utils';
import type { FleetMemberInput } from '@tricigo/types';
import {
  buildFleetRequest,
  CORPORATE_REQUEST_KEY_CORRUPT,
  CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE,
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
  CORPORATE_REQUEST_SESSION_CHANGED,
  createFleetRequestSubmission,
  processLock,
  webLocks,
  type CorporateRequestKeyStore,
} from '@tricigo/api';
import {
  FLEET_VEHICLE_TYPES,
  fleetOwnerContactPhone,
  fleetOwnerPhoneIsAsked,
  fleetRequestAnnouncement,
  fleetRequestCanSubmit,
  fleetRequestErrorTexts,
  noFleetRequestErrors,
  validateFleetRequestForm,
  type FleetRequestFormErrors,
  type FleetRequestRowErrors,
} from '@tricigo/utils/fleet/fleetRequestForm';
import { fleetActionFailure } from '@tricigo/utils/fleet/fleetMemberActions';
import { Text } from '../Text';
import { Card } from '../Card';
import { Button } from '../Button';
import { Input } from '../Input';
import { announce } from './announce';

const VEHICLE_TYPES = FLEET_VEHICLE_TYPES;

const MAX_MEMBERS = 30;

// The row fields that can show an error.
const ROW_ERROR_FIELDS: Partial<Record<keyof FleetMemberInput, keyof FleetRequestRowErrors>> = {
  driver_name: 'name',
  driver_phone: 'phone',
  driver_email: 'email',
};

// Nothing was sent, and why. The same words as a company's request, in both apps.
const NOT_SENT_KEYS: Record<string, string> = {
  [CORPORATE_REQUEST_SESSION_CHANGED]: 'rider:corporate.form_session_changed',
  [CORPORATE_REQUEST_KEY_STORAGE_FAILED]: 'rider:corporate.form_storage_failed',
  [CORPORATE_REQUEST_KEY_CORRUPT]: 'rider:corporate.form_storage_corrupt',
  [CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE]: 'rider:corporate.form_lock_unavailable',
};

interface Props {
  ownerUserId: string;
  /** The phone of the session. Empty, the form asks for one and saves that as the contact. */
  ownerPhone: string;
  /** The app's AsyncStorage: a request keeps its id there until it was sent whole. */
  requestStore: CorporateRequestKeyStore;
  /** It goes to the server: from here on, a part of it can be saved. */
  onSending?: () => void;
  onSubmitted: () => void;
}

export function FleetRequestForm({ ownerUserId, ownerPhone, requestStore, onSending, onSubmitted }: Props) {
  const { t } = useTranslation('driver');

  // A passenger who signed in with Google or Apple may have no phone on the session.
  const asksOwnerPhone = fleetOwnerPhoneIsAsked(ownerPhone);
  const [typedOwnerPhone, setTypedOwnerPhone] = useState('');

  // Fleet info
  const [fleetName, setFleetName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [city, setCity] = useState('');
  const [responsibleName, setResponsibleName] = useState('');
  const [responsibleEmail, setResponsibleEmail] = useState('');

  // Vehicles
  const [vehicleTypes, setVehicleTypes] = useState<string[]>([]);
  const [vehicleCount, setVehicleCount] = useState('');
  const [zones, setZones] = useState('');

  // Operations
  const [hoursStart, setHoursStart] = useState('');
  const [hoursEnd, setHoursEnd] = useState('');
  const [ridesPerDay, setRidesPerDay] = useState('');

  // Members
  const [members, setMembers] = useState<FleetMemberInput[]>([
    { driver_name: '', driver_phone: '', driver_email: '', driver_license_number: '', driver_id_number: '' },
  ]);

  const [errors, setErrors] = useState<FleetRequestFormErrors>(noFleetRequestErrors);
  const [showFixFields, setShowFixFields] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Nobody knows whether the drivers arrived: they cannot be sent again with changes, so the
  // form stays as it was sent until it is known.
  const [unanswered, setUnanswered] = useState(false);
  const locked = submitting || unanswered;
  // Every try is the same request for the server, also one whose answer was lost
  // and one made after the app was closed half way. On the web the tabs share the store.
  const [submission] = useState(() => createFleetRequestSubmission(requestStore, Platform.OS === 'web' ? webLocks() : processLock()));

  const toggleVehicleType = (id: string) => {
    setVehicleTypes((prev) =>
      prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id],
    );
  };

  // Typing in a field takes its error away, as in the add driver form.
  const checkedField =
    (field: 'ownerPhone' | 'responsibleEmail' | 'hoursStart' | 'hoursEnd', setValue: (value: string) => void) =>
    (value: string) => {
      setValue(value);
      setErrors((prev) => ({ ...prev, [field]: undefined }));
      setShowFixFields(false);
    };

  const updateMember = (index: number, field: keyof FleetMemberInput, value: string) => {
    setMembers((prev) =>
      prev.map((m, i) => (i === index ? { ...m, [field]: value } : m)),
    );
    const errorField = ROW_ERROR_FIELDS[field];
    if (errorField) {
      setErrors((prev) => ({
        ...prev,
        members: prev.members.map((row, i) => (i === index ? { ...row, [errorField]: undefined } : row)),
      }));
    }
    setShowFixFields(false);
  };

  const addMember = () => {
    if (members.length >= MAX_MEMBERS) return;
    setMembers((prev) => [
      ...prev,
      { driver_name: '', driver_phone: '', driver_email: '', driver_license_number: '', driver_id_number: '' },
    ]);
  };

  const removeMember = (index: number) => {
    if (members.length <= 1) return;
    setMembers((prev) => prev.filter((_, i) => i !== index));
    // The errors of the rows below move up with them.
    setErrors((prev) => ({ ...prev, members: prev.members.filter((_, i) => i !== index) }));
    setShowFixFields(false);
  };

  const validMembers = members.filter((m) => m.driver_name.trim() && m.driver_phone.trim());
  // A half-filled row turns the button on: pressing it shows what is missing.
  const canSubmit = fleetRequestCanSubmit({ fleetName, city, vehicleTypes, members, submitting });

  const handleSubmit = async () => {
    if (!ownerUserId) return;
    const found = validateFleetRequestForm({
      ownerPhone: asksOwnerPhone ? typedOwnerPhone : undefined,
      responsibleEmail, hoursStart, hoursEnd, members });
    if (found) {
      setErrors(found);
      // The fields at fault can be out of view: this line sits by the button.
      setShowFixFields(true);
      announce(fleetRequestAnnouncement(found, t));
      return;
    }
    setErrors(noFleetRequestErrors);
    setShowFixFields(false);
    setSubmitting(true);
    onSending?.();
    try {
      const { account, fleet } = buildFleetRequest({
        ownerUserId,
        ownerPhone: fleetOwnerContactPhone(ownerPhone, typedOwnerPhone),
        fleetName,
        taxId,
        city,
        responsibleName,
        responsibleEmail,
        vehicleTypes,
        vehicleCount,
        zones,
        hoursStart,
        hoursEnd,
        ridesPerDay,
        members: validMembers,
      });
      await submission.submit(account, fleet);
      // Not in a browser, where another tab may still have the form open. Nobody
      // waits for the phone here: an id that stays does no harm.
      if (Platform.OS !== 'web') void submission.forget(ownerUserId);

      onSubmitted();
    } catch (err) {
      // A try that could not even ask leaves it as unknown as it was.
      setUnanswered(submission.unanswered);
      const notSent = NOT_SENT_KEYS[(err as { code?: string } | null)?.code ?? ''];
      const sentBefore = fleetActionFailure(err) === 'already_sent';
      Alert.alert(
        t('common.error', { defaultValue: 'Error' }),
        notSent ? t(notSent)
          : submission.unanswered ? t('fleet.error_unanswered')
            : sentBefore ? t('fleet.error_already_sent') : getErrorMessage(err),
      );
      // The fleet is there to be seen and corrected.
      if (sentBefore) onSubmitted();
    } finally {
      setSubmitting(false);
    }
  };

  const errorTexts = fleetRequestErrorTexts(errors, t);

  const Chip = ({ selected, onPress, label }: { selected: boolean; onPress: () => void; label: string }) => (
    <Pressable
      onPress={onPress}
      disabled={locked}
      className={`px-3 py-2 rounded-lg border ${
        selected
          ? 'bg-primary-500 border-primary-500'
          : 'bg-white dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
      }`}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
    >
      <Text variant="caption" color={selected ? 'inverse' : 'secondary'}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <Text variant="bodySmall" color="secondary" className="mb-3">
        {t('fleet.request_intro', {
          defaultValue:
            'Registra tu flota para que tus conductores se vinculen automáticamente cuando descarguen TriciGo Conductor con su número de teléfono.',
        })}
      </Text>

      {/* Fleet */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">{t('fleet.request_fleet', { defaultValue: 'Flota' })}</Text>
        <Input
          editable={!locked}
          label={t('fleet.request_fleet_name', { defaultValue: 'Nombre de la flota *' })}
          value={fleetName}
          onChangeText={setFleetName}
          placeholder={t('fleet.request_fleet_name_placeholder', { defaultValue: 'Ej: TaxiHabana' })}
        />
        <View className="h-3" />
        <Input
          editable={!locked}
          label={t('fleet.request_tax_id', { defaultValue: 'NIT' })}
          value={taxId}
          onChangeText={setTaxId}
        />
        <View className="h-3" />
        <Input
          editable={!locked}
          label={t('fleet.request_city', { defaultValue: 'Ciudad / municipio principal *' })}
          value={city}
          onChangeText={setCity}
          placeholder={t('fleet.request_city_placeholder', { defaultValue: 'Ej: La Habana' })}
          maxLength={120}
        />
        {asksOwnerPhone && (
          <>
            <View className="h-3" />
            <Input
              editable={!locked}
              label={t('fleet.request_owner_phone', { defaultValue: 'Tu teléfono de contacto *' })}
              value={typedOwnerPhone}
              onChangeText={checkedField('ownerPhone', setTypedOwnerPhone)}
              keyboardType="phone-pad"
              placeholder={t('fleet.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
              error={errorTexts.ownerPhone}
              accessibilityHint={errorTexts.ownerPhone}
            />
          </>
        )}
        <View className="h-3" />
        <Input
          editable={!locked}
          label={t('fleet.request_responsible', { defaultValue: 'Responsable (nombre)' })}
          value={responsibleName}
          onChangeText={setResponsibleName}
        />
        <View className="h-3" />
        <Input
          editable={!locked}
          label={t('fleet.request_contact_email', { defaultValue: 'Correo de contacto' })}
          value={responsibleEmail}
          onChangeText={checkedField('responsibleEmail', setResponsibleEmail)}
          keyboardType="email-address"
          autoCapitalize="none"
          error={errorTexts.responsibleEmail}
          accessibilityHint={errorTexts.responsibleEmail}
        />
      </Card>

      {/* Vehicles */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">{t('fleet.request_vehicles', { defaultValue: 'Vehículos' })}</Text>
        <Text variant="caption" color="secondary" className="mb-2">
          {t('fleet.request_vehicle_types', { defaultValue: 'Tipos *' })}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {VEHICLE_TYPES.map((v) => (
            <Chip
              key={v.id}
              selected={vehicleTypes.includes(v.id)}
              onPress={() => toggleVehicleType(v.id)}
              label={t(`fleet.vehicle_type.${v.id}`, { defaultValue: v.label })}
            />
          ))}
        </View>
        <View className="h-3" />
        <Input
          editable={!locked}
          label={t('fleet.request_vehicle_count', { defaultValue: 'Cantidad estimada' })}
          value={vehicleCount}
          onChangeText={setVehicleCount}
          keyboardType="numeric"
          placeholder={t('fleet.request_vehicle_count_placeholder', { defaultValue: 'Ej: 12' })}
        />
        <View className="h-3" />
        <Input
          editable={!locked}
          label={t('fleet.request_zones', { defaultValue: 'Zonas que cubren (separadas por coma)' })}
          value={zones}
          onChangeText={setZones}
          placeholder={t('fleet.request_zones_placeholder', { defaultValue: 'Ej: Vedado, Habana Vieja, Miramar' })}
        />
      </Card>

      {/* Operations */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <Text variant="h4" className="mb-3">{t('fleet.request_operation', { defaultValue: 'Operación' })}</Text>
        <Text variant="caption" color="secondary" className="mb-1">
          {t('fleet.request_hours', { defaultValue: 'Horario habitual (HH:MM)' })}
        </Text>
        {/* Aligned at the top: an error under one field must not move the other */}
        <View className="flex-row items-start gap-2 mb-3">
          <View className="flex-1">
            <Input
              editable={!locked}
              value={hoursStart}
              onChangeText={checkedField('hoursStart', setHoursStart)}
              placeholder="06:00"
              error={errorTexts.hoursStart}
              accessibilityHint={errorTexts.hoursStart}
            />
          </View>
          <Text variant="body" color="secondary" className="mt-3">—</Text>
          <View className="flex-1">
            <Input
              editable={!locked}
              value={hoursEnd}
              onChangeText={checkedField('hoursEnd', setHoursEnd)}
              placeholder="22:00"
              error={errorTexts.hoursEnd}
              accessibilityHint={errorTexts.hoursEnd}
            />
          </View>
        </View>
        <Input
          editable={!locked}
          label={t('fleet.request_rides_per_day', { defaultValue: 'Viajes estimados por día (por vehículo)' })}
          value={ridesPerDay}
          onChangeText={setRidesPerDay}
          keyboardType="numeric"
          placeholder={t('fleet.request_rides_per_day_placeholder', { defaultValue: 'Ej: 8' })}
        />
      </Card>

      {/* Drivers */}
      <Card variant="outlined" padding="lg" className="mb-3">
        <View className="flex-row items-center justify-between mb-3">
          <Text variant="h4">
            {t('fleet.request_drivers', { defaultValue: 'Conductores ({{total}})', total: members.length })}
          </Text>
          {members.length < MAX_MEMBERS && !locked && (
            <Pressable
              onPress={addMember}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('fleet.add_driver', { defaultValue: 'Agregar conductor' })}
            >
              <Ionicons name="add-circle" size={28} color={colors.primary[500]} />
            </Pressable>
          )}
        </View>

        {members.map((m, i) => (
          <View key={i} className="border border-neutral-200 dark:border-cuban-dark-border rounded-xl p-3 mb-3">
            <View className="flex-row items-center justify-between mb-2">
              <Text variant="bodySmall" color="secondary">
                {t('fleet.request_driver_row', { defaultValue: 'Conductor {{row}}', row: i + 1 })}
              </Text>
              {members.length > 1 && !locked && (
                <Pressable
                  onPress={() => removeMember(i)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t('fleet.request_remove_driver', { defaultValue: 'Quitar conductor' })}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.error.DEFAULT} />
                </Pressable>
              )}
            </View>
            <Input
              editable={!locked}
              label={t('fleet.add_driver_name', { defaultValue: 'Nombre completo *' })}
              value={m.driver_name}
              onChangeText={(v) => updateMember(i, 'driver_name', v)}
              error={errorTexts.members[i]?.name}
              accessibilityHint={errorTexts.members[i]?.name}
            />
            <View className="h-2" />
            <Input
              editable={!locked}
              label={t('fleet.add_driver_phone', { defaultValue: 'Teléfono *' })}
              value={m.driver_phone}
              onChangeText={(v) => updateMember(i, 'driver_phone', v)}
              keyboardType="phone-pad"
              placeholder={t('fleet.phone_placeholder', { defaultValue: '+53 5XXXXXXX o 6XXXXXXX' })}
              error={errorTexts.members[i]?.phone}
              accessibilityHint={errorTexts.members[i]?.phone}
            />
            <View className="h-2" />
            <Input
              editable={!locked}
              label={t('fleet.add_driver_email', { defaultValue: 'Correo electrónico' })}
              value={m.driver_email ?? ''}
              onChangeText={(v) => updateMember(i, 'driver_email', v)}
              keyboardType="email-address"
              autoCapitalize="none"
              error={errorTexts.members[i]?.email}
              accessibilityHint={errorTexts.members[i]?.email}
            />
            <View className="h-2" />
            <Input
              editable={!locked}
              label={t('fleet.add_driver_license', { defaultValue: 'Nº de licencia' })}
              value={m.driver_license_number ?? ''}
              onChangeText={(v) => updateMember(i, 'driver_license_number', v)}
            />
            <View className="h-2" />
            <Input
              editable={!locked}
              label={t('fleet.add_driver_id_number', { defaultValue: 'Carné de identidad' })}
              value={m.driver_id_number ?? ''}
              onChangeText={(v) => updateMember(i, 'driver_id_number', v)}
            />
            <Text variant="caption" color="secondary" className="mt-2">
              {t('fleet.request_license_hint', {
                defaultValue: 'Podrás subir la foto de su licencia desde la lista de conductores mientras esté en revisión.',
              })}
            </Text>
          </View>
        ))}
      </Card>

      {unanswered && (
        <Text variant="bodySmall" color="error" className="mb-3">{t('fleet.error_unanswered')}</Text>
      )}
      {showFixFields && (
        <Text variant="bodySmall" color="error" className="mb-3">
          {t('fleet.add_driver_fix_fields', { defaultValue: 'Revisa los campos marcados.' })}
        </Text>
      )}

      <Button
        title={
          submitting
            ? t('fleet.request_submitting', { defaultValue: 'Enviando…' })
            : t('fleet.request_submit', { defaultValue: 'Enviar solicitud de flota' })
        }
        variant="primary"
        size="lg"
        fullWidth
        loading={submitting}
        disabled={!canSubmit}
        onPress={handleSubmit}
      />

      <Text variant="caption" color="secondary" className="mt-3 text-center">
        {t('fleet.request_limits', {
          defaultValue: 'Mínimo 1 conductor · Máximo {{max}} por solicitud',
          max: MAX_MEMBERS,
        })}
      </Text>
    </ScrollView>
  );
}
