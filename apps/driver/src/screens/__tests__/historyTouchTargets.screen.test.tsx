// TG-336: the trips screen uses the shared HistoryFilters, whose toggle and
// chips were 24 dp tall at 360 dp. Each one is now a 44 dp touch area with a
// static style (never a style function, which can lose its box on the phone).
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { expect, it, vi } from 'vitest';
import { HistoryFilters } from '@tricigo/ui/HistoryFilters';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const pressables = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  const Real = rn.Pressable as unknown as (p: Record<string, unknown>) => ReactNode;
  return { ...rn, Pressable: (p: Record<string, unknown>) => { pressables.push(p); return <Real {...p} />; } };
});

const t = (key: string) => tr(key, { ns: 'driver' });
const labels = {
  filters: t('trips_history.filters'),
  all: t('trips_history.all_statuses'),
  completed: t('trips_history.completed'),
  canceled: t('trips_history.canceled'),
  serviceType: t('trips_history.service_type'),
  paymentMethod: t('trips_history.payment_method'),
  clearFilters: t('trips_history.clear_filters'),
};
const moto = t('onboarding.moto');

it('gives the trips filter toggle, its chips and their options a 44 dp touch area', async () => {
  pressables.length = 0;
  await renderScreen(() => (
    <HistoryFilters
      filters={{ serviceType: 'moto_standard' }}
      onFilterChange={() => undefined}
      labels={labels}
      serviceTypes={[{ value: 'moto_standard', label: moto }]}
      paymentMethods={[{ value: 'cash', label: t('common.cash') }]}
    />
  ));
  await press(getButton(labels.filters));
  await press(getButton(labels.paymentMethod));
  for (const label of [labels.filters, labels.all, labels.completed, labels.canceled, moto, labels.paymentMethod, t('common.cash'), labels.clearFilters]) {
    const props = [...pressables].reverse().find(p => p.accessibilityLabel === label);
    expect(props, `no Pressable labelled ${label}`).toBeTruthy();
    expect(typeof props!.style, label).not.toBe('function');
    const style = (StyleSheet.flatten(props!.style as never) ?? {}) as Record<string, unknown>;
    expect(Number(style.minHeight), label).toBeGreaterThanOrEqual(44);
    // The header keeps its title and chevron at the two ends; every chip centres its pill.
    expect(style.justifyContent, label).toBe(label === labels.filters ? 'space-between' : 'center');
  }
});
