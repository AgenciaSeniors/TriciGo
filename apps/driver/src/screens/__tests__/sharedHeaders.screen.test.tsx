// ============================================================
// TG-104: the driver's screens that drew their own back button now use the
// shared header (@tricigo/ui ScreenHeader): a 44 pt circle with the title on
// the same 44 pt line, in the brand title type. One case per screen; the
// screens are rendered whole against the fake backend.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { readSharedHeader } from '@tricigo/screen-test/brand-layout';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import TicketDetailScreen from '../../../app/profile/ticket-detail';

const scheme = vi.hoisted(() => ({ current: 'light' as 'light' | 'dark' }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useColorScheme: () => scheme.current,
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

function expectSharedHeader(title: string) {
  const h = readSharedHeader();
  expect(h.circle).toEqual([44, 44]);
  expect(h.lineMinHeight).toBe(44);
  expect(h.title).toBe(title);
  expect(h.titleFont).toContain('BricolageGrotesque_700Bold');
}

describe('driver screens use the shared header', () => {
  it('ticket detail', async () => {
    setSearchParams({ ticketId: TICKET_ID });
    await renderScreen(TicketDetailScreen);
    await waitFor(() => expectSharedHeader('PRUEBA QA'));
  });
});
