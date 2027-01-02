// TG-7: mount only the checkout chrome. The proxy and browser are inert and
// the WebView reports a local error without making a request.
import { useEffect, type ComponentType } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { formatUSDWithCode } from '@tricigo/utils';
import { cubanDark } from '@tricigo/theme';
import { PaymentLoadingOverlay, useNetopiaCheckout } from '@/components/NetopiaCheckout';
import { painted } from './renderedContrast';

/** What the phone does, in order: the clock over the window, and the window itself. */
const phone = vi.hoisted(() => ({ did: [] as string[] }));
vi.mock('react-native', async (original) => {
  const real = await original<Record<string, ComponentType<Record<string, unknown>>>>();
  const { Modal, Text } = real as { Modal: ComponentType<Record<string, unknown>>; Text: ComponentType<Record<string, unknown>> };
  return {
    ...real,
    StatusBar: ({ barStyle }: { barStyle: string }) => {
      useEffect(() => {
        phone.did.push(`clock: ${barStyle}`);
        return () => { phone.did.push('clock: as the page'); };
      }, [barStyle]);
      return null;
    },
    Modal: (props: Record<string, unknown>) => {
      useEffect(() => { if (props.visible) phone.did.push('window'); }, [props.visible]);
      return <Modal {...props} />;
    },
    // react-native-web drops maxFontSizeMultiplier: here it stays readable.
    Text: (props: Record<string, unknown>) => <Text {...props} dataSet={{ max: String(props.maxFontSizeMultiplier ?? '') }} />,
  };
});
beforeEach(() => { phone.did = []; });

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

it('lets the amount move below the encrypted label, and never breaks it from its currency', async () => {
  await renderScreen(Checkout, { amountUsd: 9999.75 });
  const amount = await waitFor(() => getByText(formatUSDWithCode(9999.75)));
  // One text with its label: as two texts that could wrap, they went on two lines with room to spare.
  const line = amount.parentElement!;
  expect(line.textContent).toBe(`${tr('checkout.amount_label')} ${formatUSDWithCode(9999.75).replace(' ', '\u00A0')}`);
  const chip = line.parentElement!;
  const strip = chip.parentElement!;
  expect(strip.contains(getByText(tr('checkout.encrypted')))).toBe(true);
  expect(getComputedStyle(strip).flexWrap).toBe('wrap');
  expect(getComputedStyle(chip).maxWidth).toBe('100%');
  expect(getComputedStyle(chip).flexWrap).not.toBe('wrap');
  expect(getComputedStyle(line).flexShrink).toBe('1');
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

// On Android a window keeps the clock icons the app had when it opened (ReactModalHostView): dark over a dark header.
it('the clock turns white before the window opens, and goes back to the one of the page when it closes', async () => {
  await renderScreen(Checkout);
  await waitFor(() => getByText(tr('retry')));
  expect(phone.did).toEqual(['clock: light-content', 'window']);
  await press(getButton(tr('checkout.close_a11y')));
  await waitFor(() => expect(phone.did).toEqual(['clock: light-content', 'window', 'clock: as the page']));
});

it('and before the notice that the payment is being opened', async () => {
  await renderScreen(() => <PaymentLoadingOverlay visible />);
  await waitFor(() => getByText(tr('checkout.connecting_title')));
  expect(phone.did).toEqual(['clock: light-content', 'window']);
});

// At the 310 % of an iPhone the header and the footer left 36 points of 874 for the error.
it('the header and the footer stop growing at 200 %; the error and its buttons do not', async () => {
  await renderScreen(Checkout, { amountUsd: 20 });
  await waitFor(() => getByText(tr('retry')));
  const most = (text: string) => getByText(text).closest('[data-max]')!.getAttribute('data-max');
  for (const key of ['secure_title', 'protected_by', 'encrypted', 'card_data_footer']) expect(most(tr(`checkout.${key}`)), key).toBe('2');
  for (const text of [tr('checkout.offline_title'), tr('checkout.offline_body'), tr('retry'), tr('checkout.open_browser')]) expect(most(text), text).toBe('');
});

it('the two buttons of the error are centred also on two lines', async () => {
  await renderScreen(Checkout);
  await waitFor(() => getByText(tr('retry')));
  for (const text of [tr('retry'), tr('checkout.open_browser')]) expect(getComputedStyle(getByText(text)).textAlign, text).toBe('center');
});
