// ============================================================
// TG-469: the «Viaje completado» push names the wallet's unit TriciCoin (00815).
//
// The inbox keeps every push already sent, so old rows still say «TRC». The page
// must show each row as it was saved and open its ride, whatever the text says:
// nothing on the web reads the unit out of it.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/notifications',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import { notificationService } from '@tricigo/api';
import NotificationsPage from '@/app/notifications/page';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };

// As notify_ride_status_change and send-push store them in notifications.
const PUSHES = [
  ['sent before 00815', '33333333-3333-4333-8333-333333333331', 'Pago: 2,974 TRC. ¡Gracias por viajar con TriciGo!'],
  ['sent after 00815', '33333333-3333-4333-8333-333333333332', 'Pago: 2,974 TriciCoin. ¡Gracias por viajar con TriciGo!'],
] as const;

const INBOX = PUSHES.map(([, rideId, body], i) => ({
  id: `n-${i}`,
  user_id: RIDER.id,
  type: 'ride',
  title: 'Viaje completado',
  body,
  data: { type: 'ride', ride_id: rideId, status: 'completed', final_fare_cup: 2974, payment_method: 'tricicoin' },
  read: true,
  created_at: new Date().toISOString(),
}));

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/notifications', (req) => restRowsResponse(req, INBOX));
  // The live channel is a socket: this page's first read is what the test is about.
  vi.spyOn(notificationService, 'subscribeToNotifications').mockReturnValue({ unsubscribe: vi.fn() } as never);
  await backend.signIn(RIDER);
});

describe('the «Viaje completado» pushes in the web inbox (TG-469)', () => {
  it.each(PUSHES)('one %s shows its own text and opens its ride', async (_, rideId, body) => {
    await renderScreen(NotificationsPage);
    const row = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(body));
      if (!found) throw new Error(`no row says «${body}»`);
      return found;
    });

    await press(row);
    expect(navigation.router.push).toHaveBeenCalledWith(`/track/${rideId}`);
  });
});
