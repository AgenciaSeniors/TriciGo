// TG-336: on a 360 dp Android screen the "Filtros" toggle and the filter chips
// were 24.5 dp tall, and the Export CSV button was 18 x 18.5 dp because its box
// lived inside a Pressable style function. HistoryFilters is shared with the
// driver's trips screen. jsdom cannot measure, so this checks the props that
// produce each touch area: a static style with a 44 dp minimum.
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import RidesScreen from '../../../app/(tabs)/rides';

const pressables = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  const Real = rn.Pressable as unknown as (p: Record<string, unknown>) => ReactNode;
  return { ...rn, Pressable: (p: Record<string, unknown>) => { pressables.push(p); return <Real {...p} />; } };
});

const t = (key: string) => tr(key, { ns: 'rider' });

function touchStyle(label: string) {
  const props = [...pressables].reverse().find(p => p.accessibilityLabel === label);
  expect(props, `no Pressable labelled ${label}`).toBeTruthy();
  expect(typeof props!.style, `${label} uses a style function`).not.toBe('function');
  return (StyleSheet.flatten(props!.style as never) ?? {}) as Record<string, unknown>;
}

const ride = {
  id: '22222222-2222-4222-8222-222222222222', customer_id: '11111111-1111-4111-8111-111111111111',
  status: 'completed', service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
  pickup_address: 'Calle 23 y L', dropoff_address: 'Malecón y G', estimated_fare_cup: 1500,
  final_fare_cup: 1500, created_at: '2026-12-01T12:00:00Z', completed_at: '2026-12-01T12:20:00Z',
};

it('gives Filters, every chip and Export CSV a 44 dp touch area', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rides', req =>
    new URLSearchParams(req.path.split('?')[1]).has('is_scheduled') ? emptyRestResponse(req) : restRowsResponse(req, [ride]));
  const rider = { id: ride.customer_id, role: 'customer' } as User;
  useAuthStore.getState().setUser(rider);
  await backend.signIn(rider);
  pressables.length = 0;
  await renderScreen(RidesScreen);

  const exportLabel = t('rides_history.export_csv');
  await waitFor(() => getButton(exportLabel));
  const exp = touchStyle(exportLabel);
  expect(Number(exp.width)).toBeGreaterThanOrEqual(44);
  expect(Number(exp.height)).toBeGreaterThanOrEqual(44);

  await press(getButton(t('rides_history.filters')));
  const labels = ['filters', 'all_statuses', 'completed', 'canceled', 'service_type', 'payment_method']
    .map(key => t(`rides_history.${key}`));
  for (const label of labels) {
    const style = touchStyle(label);
    expect(Number(style.minHeight), label).toBeGreaterThanOrEqual(44);
    // The header keeps its title and chevron at the two ends; every chip centres its pill.
    expect(style.justifyContent, label).toBe(label === t('rides_history.filters') ? 'space-between' : 'center');
    expect(style.height, label).toBeUndefined();
  }
  // The options of an open dropdown are chips too.
  await press(getButton(t('rides_history.payment_method')));
  expect(Number(touchStyle(t('payment.cash')).minHeight)).toBeGreaterThanOrEqual(44);
});
