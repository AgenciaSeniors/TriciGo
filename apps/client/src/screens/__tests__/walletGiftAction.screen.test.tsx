import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode } from '@/stores/theme.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import { contrast, parseColour } from './colour';

const platform = vi.hoisted(() => ({ os: 'android' }));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return { ...rn, Platform: { ...rn.Platform, get OS() { return platform.os; } } };
});
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const NOTICE = 'Recarga TriciCoin para regalar.';
let backend: FakeSupabase;

function walletRow(balance: number) {
  return { id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance, held_balance: 0 };
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([]));
  useAuthStore.setState({ user: { id: RIDER } as never });
  await backend.signIn({ id: RIDER });
});

describe.each(['android', 'web'])('wallet gift action on %s (TG-111)', (os) => {
  beforeEach(() => { platform.os = os; });

  it.each([0, 2500])('a read balance of %i determines whether gifts are available', async (balance) => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(balance)]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(balance === 0 ? NOTICE : '2,500 TriciCoin'), 2000);

    const gift = getButton('Regalar');
    expect(isDisabled(gift)).toBe(balance === 0);
    expect(gift.getAttribute('aria-disabled')).toBe(balance === 0 ? 'true' : null);
    expect(screenText().includes(NOTICE)).toBe(balance === 0);
    await press(gift);
    if (balance === 0) expect(router.push).not.toHaveBeenCalled();
    else expect(router.push).toHaveBeenCalledWith('/wallet/gift');
  });

  it('does not treat a pending balance as 0, then disables when 0 arrives', async () => {
    const answers: Array<() => void> = [];
    backend.onPath('/rest/v1/wallet_accounts', (req) => new Promise<Response>((resolve) => {
      answers.push(() => resolve(restRowsResponse(req, [walletRow(0)])));
    }));
    await renderScreen(WalletScreen);
    // The native tab keeps its initial skeleton until the first read ends.
    if (os === 'android') expect(queryAllButtons('Regalar')).toHaveLength(0);
    else expect(isDisabled(getButton('Regalar'))).toBe(false);
    expect(screenText()).not.toContain(NOTICE);

    await waitFor(() => expect(answers.length).toBeGreaterThan(0), 2000);
    await act(async () => answers.forEach((answer) => answer()));
    await waitFor(() => expect(isDisabled(getButton('Regalar'))).toBe(true), 2000);
    expect(screenText()).toContain(NOTICE);
  });

  it('does not treat a failed first read as 0', async () => {
    backend.onPath('/rest/v1/wallet_accounts', () => json({ message: 'timeout' }, { status: 500 }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('wallet_accounts'))).toBe(true));
    expect(isDisabled(getButton('Regalar'))).toBe(false);
    expect(screenText()).not.toContain(NOTICE);
    await press(getButton('Regalar'));
    expect(router.push).toHaveBeenCalledWith('/wallet/gift');
  });
});

// Switched off, the button was drawn at 45 %: the shadow of the bar showed through it as a grey box, and its
// name could not be read (emulator, 2026-12-23).
describe.each(['light', 'dark'] as const)('"Regalar" switched off, %s theme', (scheme) => {
  beforeEach(async () => {
    platform.os = 'android';
    setThemeMode(scheme);
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(0)]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(isDisabled(getButton('Regalar'))).toBe(true), 2000);
  });
  afterEach(async () => { await act(async () => setThemeMode('light')); });

  /** The label and everything around it, up to the button. */
  function layers(): CSSStyleDeclaration[] {
    const button = getButton('Regalar');
    const found: CSSStyleDeclaration[] = [];
    for (let el: HTMLElement | null = getByText('Regalar'); el && el !== button.parentElement; el = el.parentElement) {
      found.push(getComputedStyle(el));
    }
    return found;
  }

  it('is not see-through', () => {
    expect(layers().map((style) => style.opacity).filter((opacity) => opacity !== '' && opacity !== '1')).toEqual([]);
  });

  it('has its own flat colour, with its name at 4.5:1 or more', () => {
    const [label, ...around] = layers();
    const fill = around.map((style) => style.backgroundColor).find((colour) => /^rgb/.test(colour) && parseColour(colour)[3] === 1);
    expect(fill).toBeDefined();
    expect(contrast(label!.color, fill!)).toBeGreaterThanOrEqual(4.5);
  });

  it('what is missing is said outside the box with the shadow', () => {
    const boxWithShadow = getButton('Regalar').parentElement!.parentElement!;
    expect(boxWithShadow.contains(getButton('Recargar'))).toBe(true);
    expect(boxWithShadow.contains(getByText(NOTICE))).toBe(false);
  });
});
