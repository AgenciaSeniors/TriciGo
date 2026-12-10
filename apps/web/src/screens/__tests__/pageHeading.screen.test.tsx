// ============================================================
// One h1 per page that says what the page is, TG-127.
//
// These pages had none in the HTML the server sends (they wait for the session
// or a lookup), or their only h1 was the brand. Checked twice: in that HTML,
// and in the page a visitor without a session sees once it loads.
// ============================================================

import type { ComponentType, ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: { code: 'ABC123', token: 'ab'.repeat(12), userId: '33333333-3333-4333-8333-333333333333' },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => navigation.params,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: null, isAuthenticated: false, isLoading: false }) }));

import BookPage from '@/app/book/page';
import LoginPage from '@/app/login/page';
import CompanySignupPage from '@/app/empresas/registro/page';
import RechargePage from '@/app/recargar/page';
import GiftPage from '@/app/gift/[code]/page';
import PromoPage from '@/app/promo/[code]/page';
import ReferPage from '@/app/refer/[code]/page';
import ClientWalletPage from '@/app/app/client/wallet/page';
import DriverWalletPage from '@/app/app/driver/wallet/page';
import DriverProfilePage from '@/app/driver-profile/[userId]/page';
import RideSharePage from '@/app/ride/share/[token]/page';
import TrackSharePage from '@/app/track/share/[token]/page';
import NotFoundPage from '@/app/not-found';
import ClientWalletLayout from '@/app/app/client/wallet/layout';
import DriverWalletLayout from '@/app/app/driver/wallet/layout';

/** [route, page, h1 in the server's HTML, h1 once loaded without a session]. */
const PAGES: [string, ComponentType, string, string][] = [
  ['/book', BookPage, 'Solicitar viaje', 'Solicitar viaje'],
  ['/login', LoginPage, 'Inicia sesión para solicitar viajes', 'Inicia sesión para solicitar viajes'],
  ['/empresas/registro', CompanySignupPage, 'Registra tu empresa', 'Registra tu empresa'],
  // The only one of these in the sitemap: its HTML was just a spinner.
  ['/recargar', RechargePage, 'Recargar billetera', 'Recargar billetera'],
  ['/gift/<code>', GiftPage, 'Abriendo regalo…', 'Abriendo regalo…'],
  ['/promo/<code>', PromoPage, '¡Tienes un descuento!', '¡Tienes un descuento!'],
  ['/refer/<code>', ReferPage, '¡Te invitaron a TriciGo!', '¡Te invitaron a TriciGo!'],
  ['/app/client/wallet', ClientWalletPage, 'Tu recarga en TriciGo', 'Tu recarga en TriciGo'],
  ['/app/driver/wallet', DriverWalletPage, 'Tu recarga en TriciGo', 'Tu recarga en TriciGo'],
  ['/driver-profile/<id>', DriverProfilePage, 'Perfil del conductor', 'Perfil del conductor'],
  ['/ride/share/<token>', RideSharePage, 'Seguimiento de viaje', 'Viaje no encontrado'],
  ['/track/share/<token>', TrackSharePage, 'Seguimiento de viaje', 'Seguimiento de viaje'],
  ['404', NotFoundPage, 'No encontramos esta página', 'No encontramos esta página'],
];

function headings(html: string): string[] {
  const root = document.createElement('div');
  root.innerHTML = html;
  return [...root.querySelectorAll('h1')].map((h) => (h.textContent ?? '').trim());
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
});
afterEach(cleanupScreens);

describe('h1 of the page', () => {
  it.each(PAGES)('%s: in the HTML of the server', (_route, Page, onServer) => {
    expect(headings(renderToString(<Page />))).toEqual([onServer]);
  });

  it.each(PAGES)('%s: once it loads', async (_route, Page, _onServer, loaded) => {
    await renderScreen(Page);
    expect(headings(document.body.innerHTML)).toEqual([loaded]);
  });

  // Next sends the fallback of these two: the pages read useSearchParams().
  it.each([
    ['client', ClientWalletLayout],
    ['driver', DriverWalletLayout],
  ])('/app/%s/wallet: in the fallback of its layout', (_app, Layout) => {
    const boundary = Layout({ children: null }) as ReactElement<{ fallback: ReactNode }>;
    expect(headings(renderToString(<>{boundary.props.fallback}</>))).toEqual(['Tu recarga en TriciGo']);
  });
});
