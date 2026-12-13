import React from 'react';
import { View, Pressable, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Card } from '@tricigo/ui/Card';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';
import { isValidVehicleYear } from '@tricigo/utils';
import type { VehicleType } from '@tricigo/types';
import { VEHICLE_CONFIGS, type VehicleConfig } from './vehicleConfigs';
import { PlateField, plateErrorText } from './PlateField';
import { canHaveNoPlate, isPlateAcceptable, keepsSavedPlate, type SavedPlate } from '@/lib/vehiclePlate';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** What "Editar vehículo" and "Agregar vehículo" ask for, as typed. */
export interface VehicleFieldsValue {
  type: VehicleType | null;
  make: string;
  model: string;
  year: string;
  color: string;
  plate: string;
  hasPlate: boolean;
  capacity: string;
}

export const EMPTY_VEHICLE_FIELDS: VehicleFieldsValue = {
  type: null,
  make: '',
  model: '',
  year: '',
  color: '',
  plate: '',
  hasPlate: true,
  capacity: '',
};

/**
 * The errors of the fields, by field (empty when everything can be saved).
 * `saved` is the vehicle being edited: a plate it keeps as it is is not checked again.
 */
export function validateVehicleFields(
  value: VehicleFieldsValue,
  t: Translate,
  saved?: SavedPlate | null,
): Record<string, string> {
  const e: Record<string, string> = {};
  if (!value.type) e.type = t('onboarding.error_vehicle_type_required', { defaultValue: 'Selecciona un tipo de vehículo' });
  if (!value.make.trim()) e.make = t('onboarding.error_make_required', { defaultValue: 'La marca es obligatoria' });
  if (!value.model.trim()) e.model = t('onboarding.error_model_required', { defaultValue: 'El modelo es obligatorio' });
  if (!isValidVehicleYear(value.year)) e.year = t('onboarding.error_year_invalid', { defaultValue: 'Año inválido' });
  if (!value.color.trim()) e.color = t('onboarding.error_color_required', { defaultValue: 'El color es obligatorio' });
  if (!keepsSavedPlate(value.plate, value.hasPlate, value.type, saved)
      && !isPlateAcceptable(value.plate, value.hasPlate, value.type)) {
    e.plate = plateErrorText(value.type, t);
  }
  const c = parseInt(value.capacity, 10);
  const maxCap = VEHICLE_CONFIGS.find((cfg) => cfg.vehicleType === value.type)?.maxCapacity ?? 16;
  if (!c || c < 1 || c > maxCap) e.capacity = t('onboarding.error_capacity_invalid', { defaultValue: 'La capacidad debe estar entre 1 y {{max}}.', max: maxCap });
  return e;
}

/** The change of fields that choosing a type brings: a moto carries one, an auto needs a plate. */
export function fieldsForType(value: VehicleFieldsValue, config: VehicleConfig): Partial<VehicleFieldsValue> {
  const patch: Partial<VehicleFieldsValue> = { type: config.vehicleType };
  if (config.vehicleType === 'moto') {
    patch.capacity = '1';
  } else if (!value.capacity || value.capacity === '0') {
    patch.capacity = String(config.defaultCapacity);
  }
  if (!canHaveNoPlate(config.vehicleType)) patch.hasPlate = true;
  return patch;
}

function FieldError({ message }: { message?: string }) {
  return message ? (
    <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="-mt-2 mb-2">{message}</Text>
  ) : null;
}

/** The type selector and the vehicle's details (make, model, year, color, plate, capacity). */
export function VehicleFields({
  value,
  onChange,
  errors,
}: {
  value: VehicleFieldsValue;
  onChange: (patch: Partial<VehicleFieldsValue>) => void;
  errors: Record<string, string>;
}) {
  const { t } = useTranslation('driver');

  return (
    <>
      {/* ── Vehicle Type Selector ── */}
      <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
        <View className="flex-row items-center mb-3">
          <Ionicons name="car-sport" size={20} color={midnightEmber.accent[500]} />
          <Text variant="body" color="primary" className="ml-2 font-semibold">
            {t('onboarding.vehicle_type', { defaultValue: 'Tipo de vehículo' })}
          </Text>
        </View>
        <View className="flex-row flex-wrap gap-3">
          {VEHICLE_CONFIGS.map((config) => {
            const isSelected = value.type === config.vehicleType;
            return (
              <Pressable
                key={config.vehicleType}
                onPress={() => onChange(fieldsForType(value, config))}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected }}
                accessibilityLabel={config.label}
                style={{
                  width: '30%',
                  borderWidth: 2,
                  borderColor: isSelected ? config.accent : midnightEmber.screen.line.default,
                  borderRadius: 12,
                  backgroundColor: isSelected ? `${config.accent}15` : midnightEmber.screen.bg.canvas,
                  padding: 12,
                  alignItems: 'center',
                }}
              >
                <Image source={config.image} style={{ width: 48, height: 48, marginBottom: 4 }} resizeMode="contain" />
                <Text
                  variant="caption"
                  style={{ color: isSelected ? config.accent : midnightEmber.screen.text.primary, fontWeight: '700' }}
                >
                  {config.label}
                </Text>
                {isSelected && (
                  <View style={{ position: 'absolute', top: 4, right: 4 }}>
                    <Ionicons name="checkmark-circle" size={16} color={config.accent} />
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
        {errors.type ? (
          <Text variant="caption" style={{ color: midnightEmber.state.danger }} className="mt-2">{errors.type}</Text>
        ) : null}
      </Card>

      {/* ── Vehicle Details ── */}
      <Card theme="light" variant="filled" padding="md" className="mb-4 bg-white">
        <View className="flex-row items-center mb-3">
          <Ionicons name="information-circle" size={20} color="#3B82F6" />
          <Text variant="body" color="primary" className="ml-2 font-semibold">
            {t('onboarding.vehicle_details_title', { defaultValue: 'Detalles del vehículo' })}
          </Text>
        </View>
        <Input
          label={t('onboarding.vehicle_make', { defaultValue: 'Marca' })}
          value={value.make}
          onChangeText={(make) => onChange({ make })}
          placeholder={t('onboarding.vehicle_make_placeholder')}
          variant="light"
        />
        <FieldError message={errors.make} />

        <Input
          label={t('onboarding.vehicle_model', { defaultValue: 'Modelo' })}
          value={value.model}
          onChangeText={(model) => onChange({ model })}
          placeholder={t('profile.vehicle_model_placeholder', { defaultValue: 'Triciclo Eléctrico' })}
          variant="light"
        />
        <FieldError message={errors.model} />

        <View className="flex-row gap-3">
          <View className="flex-1">
            <Input
              label={t('onboarding.vehicle_year', { defaultValue: 'Año' })}
              value={value.year}
              onChangeText={(year) => onChange({ year })}
              keyboardType="number-pad"
              placeholder="2024"
              variant="light"
            />
            <FieldError message={errors.year} />
          </View>
          <View className="flex-1">
            <Input
              label={t('onboarding.vehicle_color', { defaultValue: 'Color' })}
              value={value.color}
              onChangeText={(color) => onChange({ color })}
              placeholder={t('onboarding.vehicle_color_placeholder', { defaultValue: 'Azul' })}
              variant="light"
            />
            <FieldError message={errors.color} />
          </View>
        </View>

        <PlateField
          type={value.type}
          plate={value.plate}
          hasPlate={value.hasPlate}
          onChangePlate={(plate) => onChange({ plate })}
          onChangeHasPlate={(hasPlate) => onChange({ hasPlate })}
          error={errors.plate}
          variant="light"
        />

        <Input
          label={t('onboarding.max_passengers', { defaultValue: 'Máx. pasajeros' })}
          value={value.capacity}
          onChangeText={(capacity) => onChange({ capacity })}
          keyboardType="number-pad"
          placeholder="4"
          editable={value.type !== 'moto'}
          variant="light"
        />
        <FieldError message={errors.capacity} />
      </Card>
    </>
  );
}
