// ============================================================
// Driver app: Help → "Mis tickets" and the ticket detail follow what support does from the panel (TG-94).
//
// QA closed a ticket from the panel and "Mis tickets" kept saying "Abierto" after going back to the
// screen: both screens loaded once. They now load again every time the screen comes back
// (useRefreshOnFocus; refocusScreens() plays that return). The backend is the fake Supabase, over
// HTTP: supportService is the real one.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import HelpScreen from '../../../app/profile/help';
import TicketDetailScreen from '../../../app/profile/ticket-detail';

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

beforeEach(async () => {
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
  backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [ticket]));
  backend.onPath('/rest/v1/ticket_messages', (req) => restRowsResponse(req, messages));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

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
});
