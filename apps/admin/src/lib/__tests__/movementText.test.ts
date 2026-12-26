import { describe, expect, it } from 'vitest';
import { movementText } from '../movementText';

// TG-470: the row says the amount in TriciCoin, and the stored text said the same one in CUP.
describe('the stored text of a movement in the panel', () => {
  it.each([
    ['Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)', 'Recarga vía NETOPIA (~$20.00 USD)'],
    ['NETOPIA wallet recharge: 13600 CUP (~$20.00 USD)', 'Recarga vía NETOPIA (~$20.00 USD)'],
    ['Recarga vía Stripe: 13600.50 CUP (~$20 USD)', 'Recarga vía Stripe (~$20 USD)'],
    ['Refund of wallet recharge: -13600 CUP (~-$20.00 USD)', 'Devolución de una recarga (~$20.00 USD)'],
    ['Refund of wallet recharge: -13600 CUP (~-$? USD)', 'Devolución de una recarga'],
  ])('%s', (stored, shown) => {
    expect(movementText(stored)).toBe(shown);
  });

  it.each([
    // A person typed the amount: it is part of the reason.
    'Corrección: bono de aprobación igualado a 5000 CUP',
    'Recarga vía NETOPIA: 13600 CUP (~$20.00 USD), la cargué a mano',
    'Test top-up',
  ])('as it was written: %s', (stored) => {
    expect(movementText(stored)).toBe(stored);
  });

  it.each([null, undefined, '', '  '])('nothing for %o', (stored) => {
    expect(movementText(stored)).toBeNull();
  });
});
