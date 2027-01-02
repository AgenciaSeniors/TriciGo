// ============================================================
// Web /book: the address of the map's center, looked up 400 ms after the map
// stops. A lookup still out when the page closed wrote to it anyway. In a test
// run jsdom was already gone, React's read of `window` threw, and the run went
// red with every test passing (seen on the /book tests of TG-117, on a loaded
// machine).
//
// One test, in its own file: reverseGeocode keeps its answers in memory, and a
// test before it could have looked up the same center already.
// ============================================================

import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';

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

// Mapbox GL needs a real browser. This map only says that it stopped on a corner, close enough to
// choose it: from afar nobody asks for an address (TG-33).
vi.mock('next/dynamic', async () => {
  const { useEffect } = await import('react');
  return {
    default: () => function MapStandIn({ onMapCenterChange }: { onMapCenterChange?: (center: { latitude: number; longitude: number }, tooFar: boolean) => void }) {
      useEffect(() => { onMapCenterChange?.({ latitude: 23.1365, longitude: -82.3585 }, false); }, [onMapCenterChange]);
      return null;
    },
  };
});

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';

it('a lookup of the map center that answers after the page closed changes nothing', async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  const answers: Array<(response: Response) => void> = [];
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    new Promise<Response>((resolve) => { answers.push(resolve); }));
  await backend.signIn(RIDER);

  const page = await renderScreen(BookPage);
  await waitFor(() => expect(answers).toHaveLength(1), 15000);
  await page.unmount();

  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => { rejections.push(reason); };
  process.on('unhandledRejection', onRejection);
  vi.stubGlobal('window', undefined); // what is left once jsdom is torn down
  try {
    answers[0]!(json([{ main_street: 'Prado', cross_streets: ['Neptuno', 'Virtudes'] }]));
    await new Promise((resolve) => setTimeout(resolve, 500));
  } finally {
    vi.unstubAllGlobals();
    process.off('unhandledRejection', onRejection);
  }
  expect(rejections).toEqual([]);
}, 45000);
