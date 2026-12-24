// ============================================================
// TG-84: a ride notification does not show a car.
//
// The inbox drew every ride notification with a car icon, also for a
// triciclo or a moto. What the server writes for them carries no vehicle type
// (notify_ride_status_change: type, ride_id and status), and the inbox must not
// read each ride to learn it, so a ride notification gets a neutral ride icon.
// An offer's data does name the service (notify_driver_new_offer, 00356): there
// the row shows that vehicle, and keeps the neutral icon for mensajeria or an
// unknown service.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { router } from 'expo-router';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';
import NotificationsScreen from '../../../app/notifications/index';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  is_active: true,
} as const;

const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// As notify_ride_status_change and send-push store them in notifications.
const INBOX = [
  {
    id: 'n-accepted',
    user_id: RIDER.id,
    type: 'ride',
    title: 'Conductor asignado',
    body: 'Un conductor aceptó tu viaje',
    data: { type: 'ride', ride_id: RIDE_ID, status: 'accepted' },
    read: false,
    created_at: new Date().toISOString(),
  },
  // notify_driver_new_offer (00356) puts the ride's service_type in data.
  ...[
    ['moto_standard', 'Moto'],
    ['moto_deportiva', 'Moto deportiva'],
    ['auto_standard', 'Auto'],
    ['auto_confort', 'Confort'],
    ['triciclo_basico', 'Triciclo'],
    ['triciclo_cargo', 'Triciclo carga'],
    ['mensajeria', 'Mensajeria'],
    ['nave_espacial', 'Desconocido'],
  ].map(([service, label], i) => ({
    id: `n-offer-${i}`,
    user_id: RIDER.id,
    type: 'ride_offer',
    title: `Oferta ${label}`,
    body: 'Nuevo viaje cerca',
    data: { type: 'ride_offer', ride_id: RIDE_ID, offer_id: `o-${i}`, service_type: service },
    read: true,
    created_at: new Date().toISOString(),
  })),
  {
    id: 'n-chat',
    user_id: RIDER.id,
    type: 'chat',
    title: 'Mensaje nuevo',
    body: 'Ya llegué',
    data: { type: 'chat', ride_id: RIDE_ID },
    read: true,
    created_at: new Date().toISOString(),
  },
];

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, INBOX));
  useNotificationStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

function iconOf(row: HTMLElement): string | null {
  return row.querySelector('[data-icon]')?.getAttribute('data-icon') ?? null;
}

describe('notifications inbox icons (TG-84)', () => {
  it('a ride notification gets a neutral ride icon, not a car', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Conductor asignado: Un conductor aceptó tu viaje'));

    expect(iconOf(row)).not.toBe('Ionicons:car');
    expect(iconOf(row)).toBe('Ionicons:map');
  });

  it('an offer whose data names the vehicle shows that vehicle', async () => {
    await renderScreen(NotificationsScreen);
    const icon = async (label: string) =>
      iconOf(await waitFor(() => getButton(`Oferta ${label}: Nuevo viaje cerca`)));

    expect(await icon('Moto')).toBe('MaterialCommunityIcons:motorbike');
    expect(await icon('Moto deportiva')).toBe('MaterialCommunityIcons:motorbike');
    expect(await icon('Auto')).toBe('Ionicons:car');
    expect(await icon('Confort')).toBe('Ionicons:car');
    expect(await icon('Triciclo')).toBe('MaterialCommunityIcons:rickshaw');
    expect(await icon('Triciclo carga')).toBe('MaterialCommunityIcons:rickshaw');
  });

  it('keeps the neutral ride icon when the vehicle is ambiguous or unknown', async () => {
    await renderScreen(NotificationsScreen);

    // mensajeria goes to every vehicle type, so it names none.
    expect(iconOf(await waitFor(() => getButton('Oferta Mensajeria: Nuevo viaje cerca')))).toBe('Ionicons:map');
    expect(iconOf(await waitFor(() => getButton('Oferta Desconocido: Nuevo viaje cerca')))).toBe('Ionicons:map');
  });

  it('other categories keep their own icon', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Mensaje nuevo: Ya llegué'));

    expect(iconOf(row)).toBe('Ionicons:chatbubble');
  });

  it('reads the inbox once, without a request per row', async () => {
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Conductor asignado: Un conductor aceptó tu viaje'));

    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
  });
});

// TG-102 R1-02: the "Viaje completado" body comes from the server: "Pago: 2,974 TRC" since 00699,
// "Pago: $2.974 CUP" before it, whatever the payment method. Its data carries final_fare_cup and
// payment_method (00402, kept by send-push), so the inbox writes the amount from the data. Only a body
// written since 00699 can say TriciCoin: before it, the data's method was read before a ride the wallet
// did not cover was turned mixed (R1-01). Without that data the body stays as it came.
describe('the amount of a completed ride (TG-102)', () => {
  const completed = (id: string, body: string, data: Record<string, unknown>) => ({
    id, user_id: RIDER.id, type: 'ride', title: `Viaje completado ${id}`, body,
    data: { type: 'ride', ride_id: RIDE_ID, status: 'completed', ...data },
    read: true, created_at: new Date().toISOString(),
  });
  const ROWS = [
    completed('trc', 'Pago: 4,568 TRC. ¡Gracias por viajar con TriciGo!', { final_fare_cup: 4568, payment_method: 'tricicoin' }),
    // A6 of supabase/tests/00699: before 00699 the data took the method before complete_ride_and_pay
    // turned a ride the wallet did not cover into mixed, so a legacy body may say tricicoin and
    // have been settled partly in cash.
    completed('legacy', 'Pago: $2.974 CUP. ¡Gracias por viajar con TriciGo!', { final_fare_cup: 2974, payment_method: 'tricicoin' }),
    // After 00699 the body and the data carry the final method.
    completed('mixed', 'Pago: 2,974 CUP. ¡Gracias por viajar con TriciGo!', { final_fare_cup: 2974, payment_method: 'mixed' }),
    completed('cash', 'Pago: $4.568 CUP. ¡Gracias por viajar con TriciGo!', { final_fare_cup: 4568, payment_method: 'cash' }),
    completed('nodata', 'Pago: 4,568 TRC. ¡Gracias por viajar con TriciGo!', {}),
  ];

  beforeEach(() => {
    backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, ROWS));
  });

  it('names TriciCoin for a ride paid with TriciCoin, in the row and its label', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Viaje completado trc: Pago: 4,568 TriciCoin. ¡Gracias por viajar con TriciGo!'));
    expect(row.textContent).toContain('Pago: 4,568 TriciCoin. ¡Gracias por viajar con TriciGo!');
    expect(row.textContent).not.toMatch(/TRC|CUP|\$/);
  });

  it('keeps CUP on a body written before 00699, whatever method its data names (R1-01)', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Viaje completado legacy: Pago: 2,974 CUP. ¡Gracias por viajar con TriciGo!'));
    expect(row.textContent).toContain('Pago: 2,974 CUP.');
    expect(row.textContent).not.toMatch(/TriciCoin|TRC|\$/);
  });

  it('keeps CUP on a current mixed ride (R1-01)', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Viaje completado mixed: Pago: 2,974 CUP. ¡Gracias por viajar con TriciGo!'));
    expect(row.textContent).toContain('Pago: 2,974 CUP.');
    expect(row.textContent).not.toContain('TriciCoin');
  });

  it('keeps CUP for a cash ride, without the dollar sign', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Viaje completado cash: Pago: 4,568 CUP. ¡Gracias por viajar con TriciGo!'));
    expect(row.textContent).toContain('Pago: 4,568 CUP.');
    expect(row.textContent).not.toContain('$');
  });

  it('keeps the body as it came when the data does not say the amount and the method', async () => {
    await renderScreen(NotificationsScreen);
    const row = await waitFor(() => getButton('Viaje completado nodata: Pago: 4,568 TRC. ¡Gracias por viajar con TriciGo!'));
    expect(row.textContent).toContain('Pago: 4,568 TRC.');
  });

  // R1-03: only a completed ride's own body is rewritten; anything else stays as it came.
  describe('leaves other bodies alone (R1-03)', () => {
    const DATA = { final_fare_cup: 4568, payment_method: 'tricicoin' };
    const OTHERS = [
      { ...completed('wallet', 'Pago: 4,568 TRC. Recarga', DATA), type: 'wallet', data: { type: 'wallet', status: 'completed', ...DATA } },
      { ...completed('noride', 'Pago: 4,568 TRC. ¡Gracias por viajar con TriciGo!', DATA), data: { type: 'ride', status: 'completed', ...DATA } },
      completed('nodigits', 'Pago: ., TRC. ¡Gracias por viajar con TriciGo!', DATA),
      completed('cupones', 'Pago: 4568 CUPONES.', { ...DATA, payment_method: 'cash' }),
      completed('trcx', 'Pago: 4,568 TRCX.', DATA),
      completed('otheramount', 'Pago: 100 TRC. ¡Gracias por viajar con TriciGo!', DATA),
    ];

    beforeEach(() => {
      backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, OTHERS));
    });

    it.each(OTHERS.map((r) => [r.id, r.body] as const))('%s keeps its text and label', async (id, body) => {
      await renderScreen(NotificationsScreen);
      const row = await waitFor(() => getButton(`Viaje completado ${id}: ${body}`));
      expect(row.textContent).toContain(body);
      expect(row.textContent).not.toContain('TriciCoin');
    });
  });

  it('reads no ride to write the amounts', async () => {
    await renderScreen(NotificationsScreen);
    await waitFor(() => getButton('Viaje completado cash: Pago: 4,568 CUP. ¡Gracias por viajar con TriciGo!'));
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
  });
});

// TG-122: the history moves on (the daily exchange rate adjustment adds rows), so the tab opens on the gift.
describe('a gift notification', { timeout: 30_000 }, () => {
  it.each([
    [{ type: 'wallet_credit', transfer_id: 'a0000000-0000-4000-8000-000000000001' }, /^\/\(tabs\)\/wallet\?gift=a0000000-0000-4000-8000-000000000001&opened=\d+$/],
    // A credit that is not a gift (00393 also announces tips).
    [{ type: 'wallet_credit' }, /^\/\(tabs\)\/wallet$/],
  ])('with %j opens the TriciCoin tab on what it announces', async (data, route) => {
    backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, [{
      id: 'n-gift', user_id: RIDER.id, type: 'wallet_credit', title: 'Te regalaron TriciCoin', body: '600 TriciCoin', data, read: true, created_at: new Date().toISOString(),
    }]));
    await renderScreen(NotificationsScreen);
    await press(await waitFor(() => getButton(/Te regalaron TriciCoin/)));
    expect(router.push).toHaveBeenCalledWith(expect.stringMatching(route));
  });
});
