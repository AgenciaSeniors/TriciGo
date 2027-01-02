// TG-43 / R8-03. Exercise the native screen through its real history service.
// jsdom can check the options and requests, but Android still needs a clipping check.
import { expect, it } from 'vitest';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import RidesScreen from '../../../app/(tabs)/rides';

const t = (key: string) => tr(key, { ns: 'rider' });
const radios = () => Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'));

it('opens service and payment options and keeps both selections in the ride history query', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  const rider = { id: '11111111-1111-4111-8111-111111111111', role: 'customer' } as User;
  useAuthStore.getState().setUser(rider);
  await backend.signIn(rider);

  const historyQueries: URLSearchParams[] = [];
  backend.onPath('/rest/v1/rides', req => {
    const query = new URLSearchParams(req.path.split('?')[1]);
    if (!query.has('is_scheduled')) historyQueries.push(query);
    return emptyRestResponse(req);
  });

  await renderScreen(RidesScreen);
  await waitFor(() => expect(historyQueries.length).toBeGreaterThan(0));
  await press(getButton(t('rides_history.filters')));
  const statuses = radios().map(el => el.textContent);
  const options = () => radios().filter(el => !statuses.includes(el.textContent));
  const choose = async (label: string) => {
    const option = options().find(el => el.textContent === label);
    if (!option) throw new Error(`Missing filter option: ${label}`);
    const before = historyQueries.length;
    await press(option);
    expect(options()).toHaveLength(0);
    expect(getButton(label).textContent).toContain(label);
    await waitFor(() => expect(historyQueries.length).toBeGreaterThan(before));
    return historyQueries[historyQueries.length - 1]!;
  };

  await press(getButton(t('rides_history.service_type')));
  expect(options().map(el => el.textContent)).toEqual([
    'triciclo_basico', 'moto_standard', 'moto_deportiva', 'auto_standard', 'auto_confort', 'mensajeria', 'bicicleta_envio',
  ].map(slug => t(`service_type.${slug}`)));
  const moto = t('service_type.moto_standard');
  const service = await choose(moto);
  expect(service.get('service_type')).toBe('eq.moto_standard');
  expect(service.get('ride_mode')).toBe('eq.passenger');
  expect(service.has('payment_method')).toBe(false);

  await press(getButton(t('rides_history.payment_method')));
  expect(options().map(el => el.textContent)).toEqual(['cash', 'tricicoin', 'mixed'].map(key => t(`payment.${key}`)));
  const combined = await choose(t('payment.mixed'));
  expect(combined.get('service_type')).toBe('eq.moto_standard');
  expect(combined.get('payment_method')).toBe('eq.mixed');

  await press(getButton(moto));
  const delivery = await choose(t('service_type.mensajeria'));
  expect(delivery.get('or')).toBe('(ride_mode.eq.cargo,service_type.eq.mensajeria)');
  expect(delivery.has('service_type')).toBe(false);
  expect(delivery.has('ride_mode')).toBe(false);
  expect(delivery.get('payment_method')).toBe('eq.mixed');

  // TG-286: a bicycle ride is a delivery stored as service_type bicicleta_envio, ride_mode cargo.
  await press(getButton(t('service_type.mensajeria')));
  const bicycle = await choose(t('service_type.bicicleta_envio'));
  expect(bicycle.get('service_type')).toBe('eq.bicicleta_envio');
  expect(bicycle.has('ride_mode')).toBe(false);
  expect(bicycle.has('or')).toBe(false);
  expect(bicycle.get('payment_method')).toBe('eq.mixed');
});
