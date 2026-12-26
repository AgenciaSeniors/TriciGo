import { beforeEach, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { movementText } from '../movementText';

const t = (key: string, options?: Record<string, unknown>) => i18n.getFixedT(null, 'admin')(key, options ?? {});
const card = (type: string, description: string) => ({ type, reference_type: 'payment_intent', description });

beforeEach(async () => { await i18n.changeLanguage('es'); });

// TG-470: the row says the amount in TriciCoin, and the stored text said the same one in CUP.
describe('the stored text of a movement in the panel', () => {
  it.each([
    ['recharge', 'Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)', 'Recarga vía NETOPIA (~$20.00 USD)'],
    ['recharge', 'NETOPIA wallet recharge: 13600 CUP (~$20.00 USD)', 'Recarga vía NETOPIA (~$20.00 USD)'],
    ['recharge', 'Recarga vía Stripe: 13600.50 CUP (~$20 USD)', 'Recarga vía Stripe (~$20 USD)'],
    ['refund', 'Refund of wallet recharge: -13600 CUP (~-$20.00 USD)', 'Devolución de una recarga (~$20.00 USD)'],
    ['refund', 'Refund of wallet recharge: -13600 CUP (~-$? USD)', 'Devolución de una recarga'],
  ])('of a %s: %s', (type, stored, shown) => {
    expect(movementText(card(type, stored), t)).toBe(shown);
  });

  it.each([
    ['en', 'Top-up via NETOPIA (~$20.00 USD)', 'Refund of a top-up (~$20.00 USD)'],
    ['pt', 'Recarga via NETOPIA (~$20.00 USD)', 'Reembolso de uma recarga (~$20.00 USD)'],
  ])('in the language of the panel (%s)', async (language, recharge, refund) => {
    await i18n.changeLanguage(language);
    expect(movementText(card('recharge', 'Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)'), t)).toBe(recharge);
    expect(movementText(card('refund', 'Refund of wallet recharge: -13600 CUP (~-$20.00 USD)'), t)).toBe(refund);
  });

  it.each([
    // A person typed the reason of an adjustment, amount included, and it may read like the server's.
    'Recarga vía banco: 450 CUP',
    'Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)',
    'Refund of wallet recharge: -450 CUP (~-$20.00 USD)',
    'Corrección: bono de aprobación igualado a 5000 CUP',
  ])('of an adjustment, as it was written: %s', (stored) => {
    expect(movementText({ type: 'adjustment', reference_type: 'manual', description: stored }, t)).toBe(stored);
    expect(movementText({ type: 'recharge', reference_type: null, description: stored }, t)).toBe(stored);
  });

  it('of a card payment with another text, as it was written', () => {
    expect(movementText(card('recharge', 'Test top-up'), t)).toBe('Test top-up');
  });

  it.each([null, undefined, '', '  '])('nothing for %o', (stored) => {
    expect(movementText({ type: 'recharge', reference_type: 'payment_intent', description: stored }, t)).toBeNull();
  });

  it('nothing for a movement that could not be read', () => {
    expect(movementText(null, t)).toBeNull();
  });
});
