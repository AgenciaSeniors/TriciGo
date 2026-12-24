// A tab with no rows is not an empty list (TG-15). «No se detectaron pares sospechosos» under
// «Sancionados», or «Todavía nadie envió un regalo» under «Revertidos», said something false.
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Businesses from '@/app/businesses/page';
import Cancellations from '@/app/cancellations/page';
import Fraud from '@/app/fraud/page';
import Gifts from '@/app/wallet/gifts/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

const NO_MATCH = 'Nada coincide con estos filtros';

beforeEach(() => {
  const backend = installFakeSupabase();
  for (const table of ['cancellation_reviews', 'corporate_accounts', 'fraud_alerts', 'wallet_transfers', 'wallet_accounts', 'users']) backend.onPath(`/rest/v1/${table}`, emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
});

it.each([
  { name: 'Regalos', Page: Gifts, tab: 'Revertidos', nothing: 'Todavía nadie envió un regalo' },
  { name: 'Empresas', Page: Businesses, tab: 'Suspendidas', nothing: 'Sin empresas aliadas' },
])('$name: only the whole list says that there is nothing', async ({ Page, tab, nothing }) => {
  await renderScreen(Page);
  expect(screenText()).toContain(nothing);
  expect(screenText()).not.toContain(NO_MATCH);

  await press(getButton(tab));
  expect(screenText()).toContain(NO_MATCH);
  expect(screenText()).not.toContain(nothing);

  await press(getButton('Limpiar filtros'));
  expect(screenText()).toContain(nothing);
});

// These two open on a tab, so it is the first thing read: it can only speak for that tab. With every
// pair already sanctioned, «No se detectaron pares sospechosos. Buena señal.» was false.
it('Cancelaciones: «Pendientes» says only that nothing is pending', async () => {
  const nothing = 'No se detectaron pares sospechosos';
  await renderScreen(Cancellations);
  expect(screenText()).toContain('Sin casos pendientes');
  expect(screenText()).not.toContain(nothing);

  await press(getButton('Sancionados'));
  expect(screenText()).toContain(NO_MATCH);
  expect(screenText()).not.toContain(nothing);

  await press(getButton('Limpiar filtros'));
  expect(screenText()).toContain(nothing);
  expect(screenText()).not.toContain('Sin casos pendientes');
});

it('Fraude: «Sin resolver» says only that nothing waits for a review', async () => {
  await renderScreen(Fraud);
  expect(screenText()).toContain('Nada pendiente de revisión');
  expect(screenText()).not.toContain('no detectó fraude');

  await press(getButton('Todas'));
  expect(screenText()).toContain('Sin alertas registradas');
});
