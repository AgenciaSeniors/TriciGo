// TG-7: mount only the checkout chrome. The proxy and browser are inert and
// the WebView reports a local error without making a request.
import { useEffect } from 'react';
import { expect, it, vi } from 'vitest';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { formatUSDWithCode } from '@tricigo/utils';
import { cubanDark } from '@tricigo/theme';
import { useNetopiaCheckout } from '@/components/NetopiaCheckout';
import { painted } from './renderedContrast';

// Keep the fixture usable with the account-bound version of this same modal.
vi.mock('@/stores/auth.store', () => {
  const state = { user: { id: 'fixture' } };
  return { useAuthStore: Object.assign((select: (s: typeof state) => string) => select(state), { getState: () => state }) };
});
vi.mock('@tricigo/api', () => ({
  paymentService: {
    getNetopiaProxyConfig: async () => ({ enabled: true, host: 'proxy.invalid', port: 80 }),
    mintNetopiaProxyCredential: async () => null,
  },
}));
vi.mock('../../../modules/webview-proxy', () => ({
  default: { setProxyOverride: async () => true, clearProxyOverride: async () => true },
}));
vi.mock('react-native-webview', () => ({
  WebView: ({ onError }: { onError: (event: { nativeEvent: { code: number } }) => void }) => {
    useEffect(() => { onError({ nativeEvent: { code: -1009 } }); }, [onError]);
    return null;
  },
}));

function Checkout({ amountUsd }: { amountUsd?: number }) {
  const { present, checkoutElement } = useNetopiaCheckout(formatUSDWithCode);
  useEffect(() => {
    const args = {
      account: 'fixture', intentId: 'fixture', amountUsd,
      url: 'https://checkout.invalid', returnUrlBase: 'https://return.invalid',
    };
    void present(args);
  }, [present, amountUsd]);
  return checkoutElement;
}

it('lets the amount move below the encrypted label and wrap long values within the chip', async () => {
  await renderScreen(Checkout, { amountUsd: 9999.75 });
  const amount = await waitFor(() => getByText(formatUSDWithCode(9999.75)));
  const chip = amount.parentElement!;
  const strip = chip.parentElement!;
  expect(strip.contains(getByText(tr('checkout.encrypted')))).toBe(true);
  expect(getComputedStyle(strip).flexWrap).toBe('wrap');
  expect(getComputedStyle(chip).maxWidth).toBe('100%');
  expect(getComputedStyle(chip).flexWrap).toBe('wrap');
});

it('keeps Retry legible on its actual fill even when there is no amount', async () => {
  await renderScreen(Checkout);
  const label = await waitFor(() => getByText(tr('retry')));
  expect(document.body.textContent).not.toContain(tr('checkout.amount_label'));
  expect(painted(label, cubanDark.bg.paper).ratio).toBeGreaterThanOrEqual(4.5);
});

// At 320 points with text at 200 % the error did not fit: it was drawn over the amount, and the last button under the footer.
it('the error scrolls between the header and the footer, with its two buttons inside', async () => {
  await renderScreen(Checkout, { amountUsd: 499.99 });
  const retry = await waitFor(() => getByText(tr('retry')));
  let scroller = retry.parentElement!;
  while (getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement!;
  for (const text of [tr('checkout.offline_title'), tr('checkout.offline_body'), tr('checkout.open_browser')]) expect(scroller.contains(getByText(text)), text).toBe(true);
  expect(scroller.contains(getByText(formatUSDWithCode(499.99)))).toBe(false);
  expect(scroller.contains(getByText(tr('checkout.card_data_footer')))).toBe(false);
  // Centred while it fits.
  expect(getComputedStyle(scroller.firstElementChild!).flexGrow).toBe('1');
});
