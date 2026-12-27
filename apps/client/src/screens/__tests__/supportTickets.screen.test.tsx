// ============================================================
// Help → "Mis tickets" and the ticket detail follow what support does from the panel (TG-94).
//
// QA closed a ticket from the panel and "Mis tickets" kept saying "Abierto" after going back to the
// screen: both screens loaded once. They now load again every time the screen comes back
// (useRefreshOnFocus; refocusScreens() plays that return). The ticket form also asks which ride the
// problem is about, so support does not have to. The backend is the fake Supabase, over HTTP:
// supportService and rideService are the real ones.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode } from '@/stores/theme.store';
import { ticketBubbleColors } from '@tricigo/ui/ticketBubble';
import HelpScreen from '../../../app/profile/help';
import TicketDetailScreen from '../../../app/profile/ticket-detail';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const TICKET_ID = 'c7320000-0000-4000-8000-000000000001';

let backend: FakeSupabase;
let ticket: Record<string, unknown>;
let messages: Record<string, unknown>[];

// The rider's last rides, newest first (rideService.getRideHistory).
const RIDES = [
  { id: 'e7320000-0000-4000-8000-000000000001', customer_id: '11111111-1111-4111-8111-111111111111', status: 'completed',
    created_at: '2026-12-05T15:00:00Z', pickup_address: 'Capitolio, Centro Habana', dropoff_address: 'Hotel Nacional, Calle O esq. 21, Vedado' },
  { id: 'e7320000-0000-4000-8000-000000000002', customer_id: '11111111-1111-4111-8111-111111111111', status: 'canceled',
    created_at: '2026-12-04T15:00:00Z', pickup_address: 'Vedado', dropoff_address: 'Coppelia, 23 y L' },
];

beforeEach(async () => {
  ticket = {
    id: TICKET_ID,
    user_id: RIDER.id,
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
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, RIDES));
  backend.onPath('/rest/v1/ticket_messages', (req) => restRowsResponse(req, messages));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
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

// Alone the file takes well under a second. In a full run under load the light-theme
// case once went past vitest's default 5 s (cross-review pr1443-tg55), so these cases
// get 30 s, like the other screen tests that mount a whole screen.
const MOUNT_BUDGET = { timeout: 30_000 };

describe('support tickets follow the panel', MOUNT_BUDGET, () => {
  it('"Mis tickets" shows the status support set when the rider comes back', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    expect(screenText()).toContain('Abierto');

    // Support closes the ticket from the panel while the rider is elsewhere.
    ticket = { ...ticket, status: 'closed', resolved_at: '2026-12-06T23:00:00Z' };
    await comeBackToTheScreen();

    await waitFor(() => expect(screenText()).toContain('Cerrado'));
    expect(screenText()).not.toContain('Abierto');
  });

  it('the ticket shows support\'s answer and the new status when the rider comes back', async () => {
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

  it.each([['light', false], ['dark', true]] as const)("support's answer uses the colors of the %s theme (TG-150)", async (scheme, isDark) => {
    messages = [{
      id: 'd7320000-0000-4000-8000-000000000001', ticket_id: TICKET_ID, sender_id: '44444444-4444-4444-8444-444444444444',
      message: 'Hola, ya lo estamos revisando.', is_admin: true, created_at: '2026-12-06T22:30:00Z',
    }];
    setThemeMode(scheme);
    try {
      setSearchParams({ ticketId: TICKET_ID });
      await renderScreen(TicketDetailScreen);
      const text = await waitFor(() => getByText('Hola, ya lo estamos revisando.'));
      const expected = ticketBubbleColors('support', isDark);
      expect(hex(getComputedStyle(text).color)).toBe(expected.text);
      expect(hex(getComputedStyle(text.parentElement!).backgroundColor)).toBe(expected.bubble);
    } finally {
      setThemeMode('light');
    }
  });

  it('the rider says which ride the ticket is about', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    await press(getButton('Crear ticket de soporte'));

    // "Problema con viaje" is the default category: the last rides are offered.
    await waitFor(() => getByText('¿Qué viaje? (opcional)'));
    const chip = queryAllButtons(/Hotel Nacional/)[0]!;
    await press(chip);
    await typeInto(getField('Describe brevemente tu problema'), 'El conductor no llegó');
    await press(getButton('Enviar ticket'));

    const inserts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.body).toMatchObject({
      user_id: RIDER.id,
      ride_id: 'e7320000-0000-4000-8000-000000000001',
      category: 'ride_issue',
      subject: 'El conductor no llegó',
    });
  });

  // Seen on the emulator (P23): two rides of the same day read the same.
  it('two rides of a day to the same place are told apart by the hour of Cuba, in chips easy to touch', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, ['19:40', '23:05'].map((hour, i) => ({
      ...RIDES[0], id: `e7320000-0000-4000-8000-00000000001${i}`, created_at: `2026-12-18T${hour}:00Z`, dropoff_address: 'Plaza de la Catedral, La Habana Vieja',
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

  it('a ticket that is not about a ride goes without one', async () => {
    await renderScreen(HelpScreen);
    await waitFor(() => getByText('PRUEBA QA'));
    await press(getButton('Crear ticket de soporte'));
    await waitFor(() => getByText('¿Qué viaje? (opcional)'));
    await press(queryAllButtons(/Hotel Nacional/)[0]!);

    // Changing to "Otro" hides the rides, and the chosen one is not sent.
    await press(getByText('Otro'));
    expect(screenText()).not.toContain('¿Qué viaje? (opcional)');
    await typeInto(getField('Describe brevemente tu problema'), 'Una sugerencia');
    await press(getButton('Enviar ticket'));

    const inserts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/support_tickets'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.body).toMatchObject({ category: 'other', ride_id: null });
  });
});
