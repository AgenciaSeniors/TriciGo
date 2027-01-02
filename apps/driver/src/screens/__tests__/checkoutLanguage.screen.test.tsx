// ============================================================
// The card payment's loading notice in the app's language. Its texts were
// written straight into NetopiaCheckout, so with the app in English or
// Portuguese the driver read "Conectando con el pago seguro…" (follow-up of
// TG-92). The checkout itself needs the WebView and the proxy, which jsdom
// cannot run; the overlay is what every top-up shows first.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { PaymentLoadingOverlay } from '@/components/NetopiaCheckout';

// Native modules of the checkout, which the overlay does not use.
vi.mock('react-native-webview', () => ({ WebView: () => null }));
vi.mock('../../../modules/webview-proxy', () => ({ default: {} }));

const Overlay = () => <PaymentLoadingOverlay visible />;

describe.each([
  { lng: 'es', title: 'Conectando con el pago seguro…', hint: 'No cierres esta pantalla.' },
  { lng: 'en', title: 'Connecting to secure payment…', hint: "Don't close this screen." },
  { lng: 'pt', title: 'Conectando ao pagamento seguro…', hint: 'Não feche esta tela.' },
])('the payment loading notice in $lng', ({ lng, title, hint }) => {
  it('is in that language', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(Overlay);
    await waitFor(() => expect(screenText()).toContain(title));
    expect(screenText()).toContain(hint);
    if (lng !== 'es') expect(screenText()).not.toMatch(/Conectando con|cierres/);
  });
});
