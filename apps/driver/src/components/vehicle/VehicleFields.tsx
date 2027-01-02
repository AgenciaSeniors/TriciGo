import React from 'react';
import { View, Pressable, Image } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { Input } from '@tricigo/ui/Input';
import { Card } from '@tricigo/ui/Card';
import { useTranslation } from '@tricigo/i18n';
import { colors, midnightEmber } from '@tricigo/theme';
import { BICYCLE_MAX_WEIGHT_KG, isValidVehicleYear, vehicleNeedsPlate } from '@tricigo/utils';
import type { VehicleType } from '@tricigo/types';
import { VEHICLE_CONFIGS, type VehicleConfig } from './vehicleConfigs';
import { PlateField, plateErrorText } from './PlateField';
import { SportMotoField } from './SportMotoField';
import type { VehicleSportStatus } from '@tricigo/types';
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
  /** 00856: "Es una moto deportiva" (only a moto). */
  sport: boolean;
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
  sport: false,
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
  if (!value.color.trim()) e.color = t('onboarding.error_color_required', { defaultValue: 'El color es obligatorio' });
  // TG-4: a bicycle has no make, model, year, plate or seats to ask for.
  if (isBicycleFields(value)) return e;
  if (!value.make.trim()) e.make = t('onboarding.error_make_required', { defaultValue: 'La marca es obligatoria' });
  if (!value.model.trim()) e.model = t('onboarding.error_model_required', { defaultValue: 'El modelo es obligatorio' });
  if (!isValidVehicleYear(value.year)) e.year = t('onboarding.error_year_invalid', { defaultValue: 'Año inválido' });
  if (!keepsSavedPlate(value.plate, value.hasPlate, value.type, saved)
      && !isPlateAcceptable(value.plate, value.hasPlate, value.type)) {
    e.plate = plateErrorText(value.type, t);
  }
  const c = parseInt(value.capacity, 10);
  const maxCap = VEHICLE_CONFIGS.find((cfg) => cfg.vehicleType === value.type)?.maxCapacity ?? 16;
  if (!c || c < 1 || c > maxCap) e.capacity = t('onboarding.error_capacity_invalid', { defaultValue: 'La capacidad debe estar entre 1 y {{max}}.', max: maxCap });
  return e;
}

/**
 * The errors to show now (TG-337). `flagged` is what the last "Guardar" found; `current` is what
 * the same checks find in the values as they are now, and `checked` the keys those checks cover.
 * A flagged field that is valid now loses its error at once, and one still wrong shows its current
 * text. Nothing new is flagged while typing, and an error the checks do not cover (the photos)
 * stays until the next press. Returns `flagged` itself when nothing changes.
 */
export function liveFieldErrors(
  flagged: Record<string, string>,
  current: Record<string, string>,
  checked: readonly string[],
): Record<string, string> {
  let changed = false;
  const shown: Record<string, string> = {};
  for (const [key, message] of Object.entries(flagged)) {
    if (!checked.includes(key)) { shown[key] = message; continue; }
    const now = current[key];
    if (now === undefined) { changed = true; continue; }
    if (now !== message) changed = true;
    shown[key] = now;
  }
  return changed ? shown : flagged;
}

/** The keys `validateVehicleFields` can flag. */
export const VEHICLE_FIELD_KEYS = ['type', 'color', 'make', 'model', 'year', 'plate', 'capacity'] as const;

/** Whether the fields are a bicycle's (TG-4): no plate, year or seats. */
export function isBicycleFields(value: Pick<VehicleFieldsValue, 'type'>): boolean {
  return !!value.type && !vehicleNeedsPlate(value.type);
}

/**
 * The year and seats a vehicle row gets: a bicycle has none, and the columns are NOT NULL, so 0.
 */
export function vehicleNumbers(value: VehicleFieldsValue): { year: number; capacity: number } {
  if (isBicycleFields(value)) return { year: 0, capacity: 0 };
  return { year: parseInt(value.year, 10), capacity: parseInt(value.capacity, 10) };
}

/** The change of fields that choosing a type brings: a moto carries one, an auto needs a plate. */
export function fieldsForType(value: VehicleFieldsValue, config: VehicleConfig): Partial<VehicleFieldsValue> {
  const patch: Partial<VehicleFieldsValue> = { type: config.vehicleType };
  // 00856: only a moto can be sport.
  if (config.vehicleType !== 'moto') patch.sport = false;
  if (config.vehicleType === 'bicicleta') {
    // TG-4: a bicycle is always "Sin chapa" and carries no passengers.
    return { ...patch, hasPlate: false, plate: '', capacity: '0' };
  }
  // Leaving a bicycle: the new type has a plate unless the driver ticks "Sin chapa".
  if (value.type === 'bicicleta') patch.hasPlate = true;
  if (config.vehicleType === 'moto') {
    patch.capacity = '1';
  } else if (!value.capacity || value.capacity === '0') {
    patch.capacity = String(config.defaultCapacity);
  }
  if (!canHaveNoPlate(config.vehicleType)) patch.hasPlate = true;
  return patch;
}

/** The same red as the error `Input` draws for the plate: this card is white in both themes (TG-100). */
function FieldError({ message }: { message?: string }) {
  return message ? (
    <Text variant="caption" style={{ color: colors.error.dark }} className="-mt-2 mb-2">{message}</Text>
  ) : null;
}

const VEHICLE_EXAMPLES: Record<VehicleType, { make: string; model: string }> = {
  bicicleta: { make: 'Trek', model: 'Marlin 5' },
  triciclo: { make: 'Bajaj', model: 'RE' },
  moto: { make: 'Yamaha', model: 'YBR 125' },
  auto: { make: 'Lada', model: '2107' },
  confort: { make: 'Toyota', model: 'Corolla' },
};

/** The make and model hints for a type, the same in the signup and in the profile forms (TG-396). */
export function vehicleExample(type: VehicleType | null): { make: string; model: string } | undefined {
  return type ? VEHICLE_EXAMPLES[type] : undefined;
}

/** The type selector and the vehicle's details (make, model, year, color, plate, capacity). */
export function VehicleFields({
  value,
  onChange,
  errors,
  choices = VEHICLE_CONFIGS,
  typeLocked = false,
  savedSport,
}: {
  value: VehicleFieldsValue;
  onChange: (patch: Partial<VehicleFieldsValue>) => void;
  errors: Record<string, string>;
  /** The types to offer (vehicleChoices): the bicycle only once the server takes it. */
  choices?: VehicleConfig[];
  /**
   * The type cannot change (while saving): the documents being uploaded are the ones of the type
   * chosen when the save started (TG-4, Codex review of #1551: a switch mid-upload sent hidden ones).
   */
  typeLocked?: boolean;
  /** 00856: the sport mark the server has for the vehicle being edited, and why it was rejected. */
  savedSport?: { status: VehicleSportStatus | null; reason: string | null };
}) {
  const { t } = useTranslation('driver');
  const isBicycle = isBicycleFields(value);
  const example = vehicleExample(value.type);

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
          {choices.map((config) => {
            const isSelected = value.type === config.vehicleType;
            // The name in the app's language (TG-4: "Bicicleta" stayed in Spanish in English).
            const name = config.labelKey ? t(config.labelKey, { defaultValue: config.label }) : config.label;
            return (
              <Pressable
                key={config.vehicleType}
                onPress={() => onChange(fieldsForType(value, config))}
                disabled={typeLocked}
                accessibilityRole="radio"
                accessibilityState={{ checked: isSelected, disabled: typeLocked }}
                accessibilityLabel={name}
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
                  {name}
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
          <Text variant="caption" style={{ color: colors.error.dark }} className="mt-2">{errors.type}</Text>
        ) : null}
        {isBicycle ? (
          <Text variant="caption" color="primary" className="opacity-60 mt-2">
            {t('onboarding.bicycle_note', { max: BICYCLE_MAX_WEIGHT_KG })}
          </Text>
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
          accessibilityHint={errors.make}
          onChangeText={(make) => onChange({ make })}
          placeholder={example
            ? t('profile.vehicle_example', { value: example.make })
            : t('onboarding.vehicle_make_placeholder')}
          variant="light"
        />
        <FieldError message={errors.make} />

        <Input
          label={t('onboarding.vehicle_model', { defaultValue: 'Modelo' })}
          value={value.model}
          accessibilityHint={errors.model}
          onChangeText={(model) => onChange({ model })}
          placeholder={example ? t('profile.vehicle_example', { value: example.model }) : undefined}
          variant="light"
        />
        <FieldError message={errors.model} />

        <View className="flex-row gap-3">
          {!isBicycle && (
          <View className="flex-1">
            <Input
              label={t('onboarding.vehicle_year', { defaultValue: 'Año' })}
              value={value.year}
              accessibilityHint={errors.year}
              onChangeText={(year) => onChange({ year })}
              keyboardType="number-pad"
              placeholder="2024"
              variant="light"
            />
            <FieldError message={errors.year} />
          </View>
          )}
          <View className="flex-1">
            <Input
              label={t('onboarding.vehicle_color', { defaultValue: 'Color' })}
              value={value.color}
              accessibilityHint={errors.color}
              onChangeText={(color) => onChange({ color })}
              placeholder={t('onboarding.vehicle_color_placeholder', { defaultValue: 'Azul' })}
              variant="light"
            />
            <FieldError message={errors.color} />
          </View>
        </View>

        {!isBicycle && (
        <>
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
          accessibilityHint={errors.capacity}
          onChangeText={(capacity) => onChange({ capacity })}
          keyboardType="number-pad"
          placeholder="4"
          editable={value.type !== 'moto'}
          variant="light"
        />
        <FieldError message={errors.capacity} />
        {value.type === 'moto' ? (
          <SportMotoField
            checked={value.sport}
            onChange={(sport) => onChange({ sport })}
            savedStatus={savedSport?.status}
            savedReason={savedSport?.reason}
            variant="light"
          />
        ) : null}
        </>
        )}
      </Card>
    </>
  );
}
