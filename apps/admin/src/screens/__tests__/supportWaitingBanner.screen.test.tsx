// ============================================================
// Panel: the banner of the rides that wait for support (TG-15, cross-review of #2061: B1).
// A person who asked for help is never behind a number: every one of them has a row that opens.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { SupportWaitingBanner } from '@/components/support/SupportWaitingBanner';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  await backend.signIn({ id: 'admin-1' });
});

/** `asking` rides that asked for help among `total`, mixed as they come. */
const rides = (total: number, asking: number) => Array.from({ length: total }, (_, i) => ({
  ride_id: `ride-${i}`, code: `C${i}`, waiting_since: '2026-12-23T12:00:00Z', wait_s: 90,
  help_requested_at: i >= total - asking ? '2026-12-23T12:01:00Z' : null, service_type: 'triciclo_basico', estimated_fare_cup: 1250,
  pickup_address: 'Capitolio', dropoff_address: 'Vedado', pending_offers: 0, is_test: false,
  owner_id: null, owner_name: null, owner_on_shift: null, owner_assigned_at: null, owner_opened_at: null,
}));
const links = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')!.split('/')[2]);

it.each([
  // total, asking for help, rows, «y N más»
  [6, 6, 6, 0],
  [50, 50, 50, 0],
  [9, 6, 6, 3],
  [9, 2, 5, 4],
  [7, 0, 5, 2],
  [5, 1, 5, 0],
])('of %i rides, %i asking for help: %i rows and %i more', async (total, asking, rows, more) => {
  const list = rides(total, asking);
  backend.onPath('/rest/v1/rpc/admin_support_waiting_rides_v2', () => json(list));
  await renderScreen(SupportWaitingBanner);
  await waitFor(() => expect(links()).toHaveLength(rows));
  const help = list.filter((r) => r.help_requested_at).map((r) => r.ride_id);
  // Every one that asked, and first.
  expect(links().slice(0, asking)).toEqual(help);
  if (more) expect(screenText()).toContain(`y ${more} más`);
  else expect(screenText()).not.toMatch(/y \d+ más/);
});
