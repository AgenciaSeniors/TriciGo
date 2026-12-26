// ============================================================
// Web /book: a delivery goes to the server in one request (TG-117).
//
// As two requests (the ride, then its delivery_details), a lost answer to the
// first left a delivery that dispatch_ride never offers (00512). Now /book
// sends the package details inside createRide, which calls
// create_ride_with_delivery (00733): both rows in one transaction.
//
// The real page, services and estimate, against a fake backend. The trip is
// restored from the draft the page keeps in sessionStorage, so no address
// search or map is needed; the map is left out.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { i18n } from '@tricigo/i18n';
import { getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// Mapbox GL needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// The same fare config for every vehicle a delivery can use.
const FARE_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  name_es: 'Vehículo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const DRAFT = {
  pickup: { label: 'Capitolio', address: 'Prado e/ Dragones y San José', latitude: 23.1352, longitude: -82.3597 },
  dropoff: { label: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

let backend: FakeSupabase;

beforeEach(async () => {
  navigation.router.push.mockClear();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...FARE_CONFIG, slug }] : []);
  });
  // One motorcycle that takes small packages is available.
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([{
    vehicle_type: 'moto', max_weight_kg: 20, max_length_cm: 60, max_width_cm: 40, max_height_cm: 40,
    accepted_categories: ['documentos', 'paquete_pequeno', 'alimentos'], available_count: 1,
  }]));
  // The old two requests, answered, so the old page reaches the end and fails
  // on the one-request check rather than on a missing handler.
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID }, { status: 201 });
  });
  backend.onPath('/rest/v1/delivery_details', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '44444444-4444-4444-8444-444444444444' }, { status: 201 });
  });
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
    const { p_ride } = req.body as { p_ride: Record<string, unknown> };
    return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
  });
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ owner: RIDER.id, ...DRAFT }));
  localStorage.setItem('tricigo_payment_method', 'cash');
});

describe('web /book, a delivery (TG-117)', () => {
  /** The delivery form filled in; returns the request button. */
  async function fillDelivery() {
    await renderScreen(BookPage);
    await waitFor(() => expect(screenText()).toContain('Prado e/ Dragones y San José'), 15000);

    const delivery = await waitFor(() => {
      const found = queryAllButtons(/^Env[ií]o|Mensajer[ií]a/);
      expect(found.length).toBeGreaterThan(0);
      return found[0]!;
    }, 15000);
    await press(delivery);

    await typeInto(getField('Nombre completo'), 'Ana Pérez');
    await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5355551234');
    await typeInto(getField('¿Qué envías?'), 'Un sobre con papeles');

    return waitFor(() => {
      const found = queryAllButtons(/^Solicitar/);
      expect(found.length).toBeGreaterThan(0);
      return found[0]!;
    }, 15000);
  }

  it('sends the ride and its package details in one request', async () => {
    const request = await fillDelivery();
    await press(request);
    await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith(`/track/${RIDE_ID}`), 15000);

    const calls = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({
      p_ride: { customer_id: RIDER.id, ride_mode: 'cargo', status: 'searching', service_type: 'moto_standard' },
      p_delivery: {
        recipient_name: 'Ana Pérez',
        recipient_phone: '+5355551234',
        package_description: 'Un sobre con papeles',
        delivery_vehicle_type: 'moto',
      },
    });
    // No second request that a lost answer could leave unsent.
    expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
    expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/delivery_details'))).toHaveLength(0);
  }, 45000);

  it('package details the server refuses: nothing is created and the rider reads why', async () => {
    const SENTENCE = 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.';
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () =>
      json({ code: '22P02', message: SENTENCE, details: 'delivery_details_invalid', hint: 'invalid input' }, { status: 400 }));
    const request = await fillDelivery();
    await press(request);

    await waitFor(() => expect(screenText()).toContain(SENTENCE), 15000);
    expect(navigation.router.push).not.toHaveBeenCalledWith(`/track/${RIDE_ID}`);
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/cancel_ride'))).toHaveLength(0);
  }, 45000);

  // Cross-review R2: the special instructions have the API's limit, 1000
  // characters. Past it the page said "Verifica origen y destino". The field
  // stops at 1000, and if more gets in anyway the rider reads which field.
  it('the special instructions stop at 1000 characters, and past them the rider reads why', async () => {
    await fillDelivery();
    const field = getField('Ej: Tocar timbre, preguntar por Juan...') as HTMLInputElement;
    expect(field.maxLength).toBe(1000);

    await typeInto(field, 'x'.repeat(1001));
    const request = await waitFor(() => {
      const found = queryAllButtons(/^Solicitar/);
      expect(found.length).toBeGreaterThan(0);
      return found[0]!;
    }, 15000);
    await press(request);

    await waitFor(() => expect(screenText()).toContain('Las instrucciones especiales pueden tener hasta 1000 caracteres.'), 15000);
    expect(screenText()).not.toContain('Verifica origen y destino');
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'))).toHaveLength(0);
    expect(navigation.router.push).not.toHaveBeenCalledWith(`/track/${RIDE_ID}`);
  }, 45000);

  // Cross-review round 3, R1: both reasons came in Spanish whatever the language.
  describe.each([
    {
      lng: 'en',
      tooLong: 'The special instructions can be up to 1000 characters long.',
      refused: 'The delivery details could not be saved. Check the package and the recipient.',
    },
    {
      lng: 'pt',
      tooLong: 'As instruções especiais podem ter até 1000 caracteres.',
      refused: 'Não foi possível salvar os dados da entrega. Revise o pacote e o destinatário.',
    },
  ])('in $lng', ({ lng, tooLong, refused }) => {
    // The form is filled in Spanish (the helper finds its fields by their
    // Spanish texts) and the page switches before the request.
    const switchLanguage = () => act(async () => { await i18n.changeLanguage(lng); });

    it('instructions past the limit: the reason is in that language', async () => {
      const request = await fillDelivery();
      await typeInto(getField('Ej: Tocar timbre, preguntar por Juan...'), 'x'.repeat(1001));
      await switchLanguage();
      await press(request);

      await waitFor(() => expect(screenText()).toContain(tooLong), 15000);
      expect(screenText()).not.toContain('Las instrucciones especiales pueden');
    }, 45000);

    it('details the server refuses: the reason is in that language', async () => {
      backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () => json({
        code: '22P02',
        message: 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.',
        details: 'delivery_details_invalid',
        hint: 'invalid input',
      }, { status: 400 }));
      const request = await fillDelivery();
      await switchLanguage();
      await press(request);

      await waitFor(() => expect(screenText()).toContain(refused), 15000);
      expect(screenText()).not.toContain('No se pudieron guardar');
    }, 45000);
  });
});
