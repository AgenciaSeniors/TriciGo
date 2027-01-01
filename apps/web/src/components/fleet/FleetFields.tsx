'use client';

import type { ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import type { FleetEditErrorTexts, FleetEditFormValues } from '@tricigo/utils/fleet/fleetEditForm';
import { FLEET_VEHICLE_TYPES } from '@tricigo/utils/fleet/fleetRequestForm';
import { FieldError } from '@/components/FormField';
import { ManyChoices } from '@/components/ui/Choice';
import { FieldPair, Fields, TextField } from '@/components/ui/Field';
import { Card, Group } from '@/components/ui/Group';

const digits = (text: string) => text.replace(/\D/g, '');

/** The fleet itself, in the request and when its owner corrects it. */
export function FleetFields({ id, value, errors, readOnly, autoFocus, onChange, children }: {
  id: string;
  value: FleetEditFormValues;
  errors: FleetEditErrorTexts;
  readOnly?: boolean;
  autoFocus?: boolean;
  onChange: (part: Partial<FleetEditFormValues>) => void;
  /** More fields of the first group. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('web');
  return (
    <>
      <Group title={t('fleet.request_fleet')}>
        <Card padded>
          <Fields>
            <TextField id={`${id}-name`} label={t('fleet.request_fleet_name')} type="text" autoComplete="organization" autoFocus={autoFocus} readOnly={readOnly} placeholder={t('fleet.request_fleet_name_placeholder')} value={value.name} onChange={(e) => onChange({ name: e.target.value })} error={errors.name} />
            <TextField id={`${id}-city`} label={t('fleet.request_city')} type="text" autoComplete="off" maxLength={120} readOnly={readOnly} placeholder={t('fleet.request_city_placeholder')} value={value.city} onChange={(e) => onChange({ city: e.target.value })} error={errors.city} />
            {children}
          </Fields>
        </Card>
      </Group>
      <Group title={t('fleet.request_vehicles')}>
        <Card padded>
          <Fields>
            <div id={`${id}-types`} tabIndex={-1}>
              <ManyChoices
                label={t('fleet.request_vehicle_types')}
                options={FLEET_VEHICLE_TYPES.map((type) => ({ value: type.id, label: t(`fleet.vehicle_type.${type.id}`) }))}
                values={value.vehicleTypes}
                disabled={readOnly}
                onChange={(vehicleTypes) => onChange({ vehicleTypes })}
              />
              {errors.vehicleTypes && <FieldError>{errors.vehicleTypes}</FieldError>}
            </div>
            <TextField id={`${id}-count`} label={t('fleet.request_vehicle_count')} type="text" inputMode="numeric" autoComplete="off" maxLength={4} readOnly={readOnly} placeholder={t('fleet.request_vehicle_count_placeholder')} value={value.vehicleCount} onChange={(e) => onChange({ vehicleCount: digits(e.target.value) })} error={errors.vehicleCount} />
            <TextField id={`${id}-zones`} label={t('fleet.request_zones')} type="text" autoComplete="off" readOnly={readOnly} placeholder={t('fleet.request_zones_placeholder')} value={value.zones} onChange={(e) => onChange({ zones: e.target.value })} />
          </Fields>
        </Card>
      </Group>
      <Group title={t('fleet.request_operation')}>
        <Card padded>
          <Fields>
            <FieldPair>
              <TextField id={`${id}-start`} label={t('company_signup.hours_start_label')} type="time" readOnly={readOnly} value={value.hoursStart} onChange={(e) => onChange({ hoursStart: e.target.value })} error={errors.hoursStart} />
              <TextField id={`${id}-end`} label={t('company_signup.hours_end_label')} type="time" readOnly={readOnly} value={value.hoursEnd} onChange={(e) => onChange({ hoursEnd: e.target.value })} error={errors.hoursEnd} />
            </FieldPair>
            <TextField id={`${id}-rides`} label={t('fleet.request_rides_per_day')} type="text" inputMode="numeric" autoComplete="off" maxLength={4} readOnly={readOnly} placeholder={t('fleet.request_rides_per_day_placeholder')} value={value.ridesPerDay} onChange={(e) => onChange({ ridesPerDay: digits(e.target.value) })} error={errors.ridesPerDay} />
          </Fields>
        </Card>
      </Group>
    </>
  );
}
