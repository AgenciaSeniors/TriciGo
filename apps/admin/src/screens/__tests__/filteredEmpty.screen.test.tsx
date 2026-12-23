// A tab with no rows is not an empty list (TG-15). «No se detectaron pares sospechosos» under
// «Sancionados», or «Todavía nadie envió un regalo» under «Revertidos», said something false.
import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Businesses from '@/app/businesses/page';
import Cancellations from '@/app/cancellations/page';
import Gifts from '@/app/wallet/gifts/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const NO_MATCH = 'Nada coincide con estos filtros';

it.each([
  { name: 'Cancelaciones', Page: Cancellations, tab: 'Sancionados', nothing: 'No se detectaron pares sospechosos' },
  { name: 'Regalos', Page: Gifts, tab: 'Revertidos', nothing: 'Todavía nadie envió un regalo' },
  { name: 'Empresas', Page: Businesses, tab: 'Suspendidas', nothing: 'Sin empresas aliadas' },
])('$name: only the whole list says that there is nothing', async ({ Page, tab, nothing }) => {
  const backend = installFakeSupabase();
  for (const table of ['cancellation_reviews', 'corporate_accounts', 'wallet_transfers', 'wallet_accounts', 'users']) backend.onPath(`/rest/v1/${table}`, emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
  await renderScreen(Page);
  expect(screenText()).toContain(nothing);
  expect(screenText()).not.toContain(NO_MATCH);

  await press(getButton(tab));
  expect(screenText()).toContain(NO_MATCH);
  expect(screenText()).not.toContain(nothing);

  await press(getButton('Limpiar filtros'));
  expect(screenText()).toContain(nothing);
});
