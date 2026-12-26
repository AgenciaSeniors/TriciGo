// ============================================================
// Driver app: Help → "Mis tickets" and the ticket detail follow what support does from the panel (TG-94).
//
// QA closed a ticket from the panel and "Mis tickets" kept saying "Abierto" after going back to the
// screen: both screens loaded once. They now load again every time the screen comes back
// (useRefreshOnFocus; refocusScreens() plays that return). The ticket form also asks which trip the
// problem is about, so support does not have to. The backend is the fake Supabase, over HTTP:
// supportService and driverService are the real ones.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { ticketBubbleColors } from '@tricigo/ui/ticketBubble';
import HelpScreen from '../../../app/profile/help';
import TicketDetailScreen from '../../../app/profile/ticket-detail';

const scheme = vi.hoisted(() => ({ current: 'light' as 'light' | 'dark' }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useColorScheme: () => scheme.current,
}));
// The ticket detail paints its page and bubbles with NativeWind's scheme (usePageScheme, TG-358).
vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: scheme.current, setColorScheme: () => undefined, toggleColorScheme: () => undefined }),
  cssInterop: <T,>(component: T) => component,
  remapProps: <T,>(component: T) => component,
  vars: (v: Record<string, string>) => v,
}));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const TICKET_ID = 'c7320000-0000-4000-8000-000000000001';

let backend: FakeSupabase;
let ticket: Record<string, unknown>;
let messages: Record<string, unknown>[];

const DRIVER_PROFILE_ID = '55555555-5555-4555-8555-555555555555';
// The driver's last trips, newest first (driverService.getTripHistory).
const TRIPS = [
  { id: 'e7320000-0000-4000-8000-000000000001', driver_id: DRIVER_PROFILE_ID, status: 'completed',
    created_at: '2026-12-05T15:00:00Z', pickup_address: 'Capitolio, Centro Habana', dropoff_address: 'Hotel Nacional, Calle O esq. 21, Vedado' },
];

beforeEach(async () => {
  scheme.current = 'light';
  ticket = {
    id: TICKET_ID,
    user_id: DRIVER.id,
    ride_id: null,
    category: 'other',
    subject: 'PRUEBA QA',
    description: null,
    status: 'open',
    priority: 'normal',
    created_at: '2026-12-06T22:00:00Z',
    updated_at: null,
    resolved_at: null,
  };
  messages = [];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/support_tickets', (req) =>
    req.method === 'POST' ? json({ ...ticket, ...(req.body as object) }, { status: 201 }) : restRowsResponse(req, [ticket]),
  );
  backend.onPath('/rest/v1/rides', (req) =>
    restRowsResponse(req, req.path.includes(`driver_id=eq.${DRIVER_PROFILE_ID}`) ? TRIPS : []),
  );
  backend.onPath('/rest/v1/ticket_messages', (req) => restRowsResponse(req, messages));
  useAuthStore.getState().setUser(DRIVER as never);
  useDriverStore.getState().setProfile({ id: DRIVER_PROFILE_ID, user_id: DRIVER.id, status: 'approved' } as never);
  await backend.signIn(DRIVER);
});

/** "rgb(30, 58, 95)" → "#1E3A5F" */
function hex(css: string): string {
  return `#${(css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

async function comeBackToTheScreen() {
  await act(async () => {
    refocusScreens();
  });
}

describe('support tickets follow the panel', () => {
  it('"Mis tickets" shows the status support set when the driver comes back', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    expect(screenText()).toContain('Abierto');

    // Support closes the ticket from the panel while the driver is elsewhere.
    ticket = { ...ticket, status: 'closed', resolved_at: '2026-12-06T23:00:00Z' };
    await comeBackToTheScreen();

    await waitFor(() => expect(screenText()).toContain('Cerrado'));
    expect(screenText()).not.toContain('Abierto');
  });

  it('the ticket shows support\'s answer and the new status when the driver comes back', async () => {
    setSearchParams({ ticketId: TICKET_ID });
    await renderScreen(TicketDetailScreen);
    await waitFor(() => getByText('No hay mensajes aún. Escribe el primero.'));
    expect(screenText()).toContain('Abierto');

    ticket = { ...ticket, status: 'in_progress' };
    messages = [
      {
        id: 'd7320000-0000-4000-8000-000000000001',
        ticket_id: TICKET_ID,
        sender_id: '44444444-4444-4444-8444-444444444444',
        message: 'Hola, ya lo estamos revisando.',
        is_admin: true,
        created_at: '2026-12-06T22:30:00Z',
      },
    ];
    await comeBackToTheScreen();

    await waitFor(() => getByText('Hola, ya lo estamos revisando.'));
    expect(screenText()).toContain('En proceso');
  });

  it('the driver says which trip the ticket is about', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    await press(getButton('Crear ticket de soporte'));

    await waitFor(() => getByText('¿Qué viaje? (opcional)'));
    const ride = () => queryAllButtons(/Hotel Nacional/)[0]!;
    // Both groups of options are big enough for a thumb, and the chosen trip is dark on the orange.
    expect(getComputedStyle(getButton('Otro')).minHeight).toBe('44px');
    expect(getComputedStyle(ride()).minHeight).toBe('44px');
    await press(ride());
    expect(getComputedStyle(getByText(/Hotel Nacional/)).color).toBe('rgb(17, 17, 17)');
    await typeInto(getField('Describe brevemente tu problema'), 'El pasajero no pagó');
    await press(getButton('Enviar ticket'));

    const inserts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.body).toMatchObject({
      user_id: DRIVER.id,
      ride_id: 'e7320000-0000-4000-8000-000000000001',
      category: 'ride_issue',
      subject: 'El pasajero no pagó',
    });
  });

  // Seen on the emulator (P23): two trips of the same day read the same.
  it('two trips of a day to the same place are told apart by the hour of Cuba, in chips easy to touch', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, ['19:40', '23:05'].map((hour, i) => ({
      ...TRIPS[0], id: `e7320000-0000-4000-8000-00000000001${i}`, created_at: `2026-12-18T${hour}:00Z`, dropoff_address: 'Plaza de la Catedral, La Habana Vieja',
    }))));
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    await press(getButton('Crear ticket de soporte'));
    await waitFor(() => getByText('¿Qué viaje? (opcional)'));
    const chips = queryAllButtons(/Plaza de la Catedral/);
    expect(chips.map((chip) => chip.textContent!.replace(/\s/g, ' '))).toEqual([
      '18 dic, 3:40 p. m. · Plaza de la Catedral', '18 dic, 7:05 p. m. · Plaza de la Catedral',
    ]);
    for (const chip of [...chips, getByText('Otro').parentElement!]) expect(parseFloat(getComputedStyle(chip).minHeight)).toBeGreaterThanOrEqual(44);
  });

  it('a ticket that is not about a trip goes without one', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    await press(getButton('Crear ticket de soporte'));
    await waitFor(() => getByText('¿Qué viaje? (opcional)'));
    await press(queryAllButtons(/Hotel Nacional/)[0]!);

    await press(getByText('Otro'));
    // Dark on the orange, 5.7:1; white gave 3.3:1.
    expect(getComputedStyle(getByText('Otro')).color).toBe('rgb(17, 17, 17)');
    expect(screenText()).not.toContain('¿Qué viaje? (opcional)');
    await typeInto(getField('Describe brevemente tu problema'), 'Una sugerencia');
    await press(getButton('Enviar ticket'));

    const inserts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.body).toMatchObject({ category: 'other', ride_id: null });
  });
});

// TG-150: in dark mode support's answer was dark text on a dark bubble.
describe("support's answer follows the theme", () => {
  it.each([['light', false], ['dark', true]] as const)('%s', async (name, isDark) => {
    scheme.current = name;
    messages = [{
      id: 'd7320000-0000-4000-8000-000000000001', ticket_id: TICKET_ID, sender_id: '44444444-4444-4444-8444-444444444444',
      message: 'Hola, ya lo estamos revisando.', is_admin: true, created_at: '2026-12-06T22:30:00Z',
    }];
    setSearchParams({ ticketId: TICKET_ID });
    await renderScreen(TicketDetailScreen);
    const text = await waitFor(() => getByText('Hola, ya lo estamos revisando.'));
    const expected = ticketBubbleColors('support', isDark);
    expect(hex(getComputedStyle(text).color)).toBe(expected.text);
    expect(hex(getComputedStyle(text.parentElement!).backgroundColor)).toBe(expected.bubble);
  });
});
