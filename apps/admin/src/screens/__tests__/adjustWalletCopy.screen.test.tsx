// ============================================================
// TG-120: the "adjust balance" flow used four names for one thing: the button
// said "Ajustar saldo TC", the title "TriciCoin", the account toggle
// "Pasajero (wallet)" / "Conductor (cuota)", the amount "Monto (CUP)" and the
// preview "Cuota conductor" / "Wallet pasajero", plus "email business".
// ============================================================
import { describe, expect, it } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { AdjustWalletModal } from '@/components/ui/AdjustWalletModal';

const noop = () => {};

async function openFilled(isDriver: boolean) {
  await renderScreen(() => <AdjustWalletModal open userName="Ana Test" isDriver={isDriver} loading={false} onConfirm={noop} onCancel={noop} />);
  await typeInto(document.querySelector('input[type="number"]') as HTMLInputElement, '1500');
  await typeInto(document.querySelector('textarea, input:not([type="number"])') as HTMLInputElement, 'Ajuste de prueba');
}

describe('AdjustWalletModal texts (TG-120)', () => {
  it.each([true, false])('names the unit TriciCoin and nothing else (driver: %s)', async (isDriver) => {
    await openFilled(isDriver);
    const text = screenText();
    expect(text).toContain('TriciCoin');
    expect(text).not.toMatch(/\bTC\b|\bTRC\b|\bCUP\b|wallet|cuota|email business/i);
  });

  it('the preview names the account the toggle chose', async () => {
    await openFilled(true);
    expect(screenText()).toMatch(/1,500\s*TriciCoin\s*→\s*saldo de trabajo del conductor/);
    await press(getButton('Pasajero'));
    expect(screenText()).toMatch(/1,500\s*TriciCoin\s*→\s*saldo del pasajero/);
  });
});
