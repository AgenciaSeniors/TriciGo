// ============================================================
// TG-74: copy. The login says Cuba, not only La Habana; plurals and labels that
// were in English, in es, en and pt.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import Constants from 'expo-constants';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import CorporateRequestForm from '@/components/CorporateRequestForm';
import LoginScreen from '../../../app/(auth)/login';
import SupportScreen from '../../../app/support';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
  marketing_opt_in: null,
} as const;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('copy', () => {
  it('the login says Cuba, not only La Habana', async () => {
    await renderScreen(LoginScreen);
    expect(screenText()).toContain('Tu plataforma de movilidad en Cuba');
    expect(screenText()).not.toContain('La Habana');
  });

  it('Soporte shows the version of the app, not one written by hand', async () => {
    const before = Constants.expoConfig!.version;
    Constants.expoConfig!.version = '9.8.7';
    try {
      await renderScreen(SupportScreen);
      expect(screenText()).toContain('TriciGo v9.8.7');
      expect(screenText()).not.toContain('v1.0.0');
    } finally {
      Constants.expoConfig!.version = before;
    }
  });

  it('the corporate account asks for the NIT and the Correo', async () => {
    await renderScreen(() => <CorporateRequestForm onSubmitted={() => undefined} />);
    expect(screenText()).toContain('NIT');
    expect(screenText()).toContain('Correo');
    expect(screenText()).not.toMatch(/RUC|Tax ID|Email/);
  });

  it('plurals and translated labels in es, en and pt', () => {
    const t = (key: string, ns: string, lng: string, count?: number) =>
      String(i18n.t(key, { ns, lng, ...(count === undefined ? {} : { count }) }));
    const cases: [string, string, Record<string, [string, string]>][] = [
      ['ride.driver_profile_review_count', 'rider', { es: ['· 1 reseña', '· 3 reseñas'], en: ['· 1 review', '· 3 reviews'], pt: ['· 1 avaliação', '· 3 avaliações'] }],
      ['ride.driver_profile_trips', 'rider', { es: ['viaje', 'viajes'], en: ['trip', 'trips'], pt: ['viagem', 'viagens'] }],
      ['ride.nearby_vehicles', 'rider', { es: ['1 vehículo cerca', '3 vehículos cerca'], en: ['1 vehicle nearby', '3 vehicles nearby'], pt: ['1 veículo próximo', '3 veículos próximos'] }],
      ['ride.split_with_count', 'rider', { es: ['Dividido con 1 persona', 'Dividido con 3 personas'], en: ['Split with 1 person', 'Split with 3 people'], pt: ['Dividido com 1 pessoa', 'Dividido com 3 pessoas'] }],
      ['safety.trusted_contacts_count', 'common', { es: ['1 contacto de confianza', '3 contactos de confianza'], en: ['1 trusted contact', '3 trusted contacts'], pt: ['1 contato de confiança', '3 contatos de confiança'] }],
      ['onboarding.vehicle_capacity', 'driver', { es: ['1 pasajero', '3 pasajeros'], en: ['1 passenger', '3 passengers'], pt: ['1 passageiro', '3 passageiros'] }],
      ['home.waypoints_badge', 'driver', { es: ['1 parada', '3 paradas'], en: ['1 stop', '3 stops'], pt: ['1 parada', '3 paradas'] }],
      ['earnings.trips_at_hour', 'driver', { es: ['1 viaje', '3 viajes'], en: ['1 trip', '3 trips'], pt: ['1 viagem', '3 viagens'] }],
    ];
    for (const [key, ns, byLng] of cases) {
      for (const [lng, [one, other]] of Object.entries(byLng)) {
        expect(t(key, ns, lng, 1), `${lng} ${ns}:${key} 1`).toBe(one);
        expect(t(key, ns, lng, 3), `${lng} ${ns}:${key} 3`).toBe(other);
      }
    }
    expect(['es', 'en', 'pt'].map((l) => t('common.call', 'rider', l))).toEqual(['Llamar', 'Call', 'Ligar']);
    expect(['es', 'en', 'pt'].map((l) => t('common.chat', 'rider', l))).toEqual(['Mensaje', 'Message', 'Mensagem']);
    expect(['es', 'en', 'pt'].map((l) => t('profile.driver_app_name', 'common', l))).toEqual([
      'TriciGo Conductor',
      'TriciGo Driver',
      'TriciGo Motorista',
    ]);
    expect(t('fleet.add_driver_email', 'driver', 'es')).toBe('Correo electrónico');
    expect(t('alert_cancellation_body', 'driver', 'es')).not.toMatch(/match score/i);
  });
});
