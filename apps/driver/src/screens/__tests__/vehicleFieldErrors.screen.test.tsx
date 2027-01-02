import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n, useTranslation } from '@tricigo/i18n';
import { getField, queryAllByText, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import {
  EMPTY_VEHICLE_FIELDS,
  validateVehicleFields,
  VehicleFields,
  type VehicleFieldsValue,
} from '@/components/vehicle/VehicleFields';

// jsdom does not implement a native screen reader. Inspect the hint received by
// each TextInput, keeping the actual label, error text and change handlers.
const hints = vi.hoisted(() => new Map<string, string | undefined>());
vi.mock('react-native', async (original) => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    TextInput: (props: import('react-native').TextInputProps) => {
      if (props.accessibilityLabel) hints.set(props.accessibilityLabel, props.accessibilityHint);
      return <rn.TextInput {...props} />;
    },
  };
});

function Form() {
  const { t } = useTranslation('driver');
  const [value, setValue] = useState<VehicleFieldsValue>({ ...EMPTY_VEHICLE_FIELDS, type: 'auto' });
  return (
    <VehicleFields
      value={value}
      errors={validateVehicleFields(value, t)}
      onChange={(patch) => setValue((current) => ({ ...current, ...patch }))}
    />
  );
}

const fields = [
  ['vehicle_make', 'error_make_required', 'Lada'],
  ['vehicle_model', 'error_model_required', '2105'],
  ['vehicle_year', 'error_year_invalid', '1985'],
  ['vehicle_color', 'error_color_required', 'Azul'],
  ['max_passengers', 'error_capacity_invalid', '4'],
] as const;

beforeEach(() => { hints.clear(); });

it.each(['es', 'en', 'pt'])('matches each native hint to its visible vehicle error in %s', async (lang) => {
  await i18n.changeLanguage(lang);
  await renderScreen(Form);
  for (const [labelKey, errorKey, corrected] of fields) {
    const label = i18n.t('onboarding.' + labelKey, { ns: 'driver' });
    const message = i18n.t('onboarding.' + errorKey, { ns: 'driver', max: 16 });
    const field = getField(label);
    expect(queryAllByText(message)).toHaveLength(1);
    expect.soft(hints.get(label), label).toBe(message);
    await typeInto(field, corrected);
    expect(queryAllByText(message)).toHaveLength(0);
    expect(hints.get(label)).toBeUndefined();
  }
});
