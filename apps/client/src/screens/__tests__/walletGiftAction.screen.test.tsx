import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import { contrast, over, parseColour, sameColour } from './colour';

const platform = vi.hoisted(() => ({ os: 'android', text: 1 }));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  return {
    ...rn,
    Platform: { ...rn.Platform, get OS() { return platform.os; } },
    useWindowDimensions: () => ({ ...rn.useWindowDimensions(), fontScale: platform.text }),
  };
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

// jsdom measures nothing: the width is Montserrat 700 at 15 with its letter spacing ("Recarregar", the
// widest label of the three languages), and the row is what the phone leaves after its two margins of 14.
const WIDEST = 90.2;
it.each([
  [320, 1, false], [360, 1.3, false], [320, 1.3, true], [360, 2, true], [411, 2, true],
])('on a %i dp phone with text at %f no action breaks its label', async (phone, text, stacked) => {
  platform.os = 'android';
  platform.text = text;
  try {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(2500)]));
    await renderScreen(WalletScreen);
    const recharge = await waitFor(() => getButton('Recargar'));
    const row = getComputedStyle(recharge.parentElement!);
    const [a, b] = [recharge, getButton('Regalar')].map((el) => getComputedStyle(el)) as [CSSStyleDeclaration, CSSStyleDeclaration];
    const px = (value: string) => Number.parseFloat(value) || 0;
    const room = phone - 28;
    const gap = px(row.columnGap || row.gap);
    expect(row.flexWrap).toBe('wrap');
    expect([a.flexGrow, a.flexBasis]).toEqual([b.flexGrow, b.flexBasis]);
    expect(2 * px(a.flexBasis) + gap > room).toBe(stacked);
    expect((stacked ? room : (room - gap) / 2) - px(a.paddingLeft) - px(a.paddingRight)).toBeGreaterThanOrEqual(WIDEST * text);
  } finally {
    platform.text = 1;
  }
});

it.each(['light', 'dark'] as const)('gives native wallet actions equal width and makes recharge the strongest action in %s', async (scheme) => {
  platform.os = 'android';
  const originalScheme = themeStore.getState().resolvedScheme;
  themeStore.setState({ resolvedScheme: scheme });
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(2500)]));
  const screen = await renderScreen(WalletScreen);
  try {
    const recharge = await waitFor(() => getButton('Recargar'));
    const gift = getButton('Regalar');
    const row = recharge.parentElement!;
    const rechargeStyle = getComputedStyle(recharge);
    const giftStyle = getComputedStyle(gift);
    expect(gift.parentElement).toBe(row);
    expect(getComputedStyle(row).flexDirection).toBe('row');
    expect(Number.parseFloat(getComputedStyle(row).gap)).toBeGreaterThan(0);
    expect(rechargeStyle.flexGrow).toBe('1');
    expect(giftStyle.flexGrow).toBe(rechargeStyle.flexGrow);
    expect(giftStyle.flexBasis).toBe(rechargeStyle.flexBasis);
    expect(sameColour(rechargeStyle.backgroundColor, colors.brand.orange)).toBe(true);
    expect(sameColour(giftStyle.backgroundColor, colors.brand.orange)).toBe(false);

    const rechargeContrast = contrast(getComputedStyle(getByText('Recargar')).color, rechargeStyle.backgroundColor);
    const giftContrast = contrast(getComputedStyle(getByText('Regalar')).color, giftStyle.backgroundColor);
    expect(giftContrast).toBeGreaterThanOrEqual(4.5);
    expect(rechargeContrast).toBeGreaterThanOrEqual(4.5);
    // Orange identifies the primary action. The active secondary label must use active ink,
    // even when that gives it more text contrast than the primary button.
    const giftInk = getComputedStyle(getByText('Regalar')).color;
    const tokens = scheme === 'dark' ? cubanDark : cubanLight;
    expect(sameColour(giftInk, tokens.ink.primary)).toBe(true);
    expect(sameColour(giftInk, buttonDisabledColors[scheme].label)).toBe(false);
    expect(isDisabled(gift)).toBe(false);

    for (const button of [gift, recharge]) {
      await act(async () => {
        button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1 }));
        // react-native-web activates the pressed state after 50 ms.
        await new Promise((resolve) => setTimeout(resolve, 60));
      });
      try {
        const label = getByText(button === gift ? 'Regalar' : 'Recargar');
        // What the finger sees: the fill of the touch, over the button's own colour.
        const resting = getComputedStyle(button).backgroundColor;
        const fill = Array.from(button.querySelectorAll('*')).map((el) => getComputedStyle(el)).find((css) => css.position === 'absolute' && /^rgb/.test(css.backgroundColor));
        const background = fill ? over(fill.backgroundColor, resting) : resting;
        if (button === gift) expect.soft(contrast(background, resting), `gift changes its fill in ${scheme}`).toBeGreaterThan(1.15);
        // Opacity on the content wrapper fades the label even if its own color is opaque.
        let opacity = 1;
        for (let node: HTMLElement | null = label; node && button.contains(node); node = node.parentElement) {
          opacity *= Number(getComputedStyle(node).opacity || 1);
        }
        const [r, g, b, a] = parseColour(getComputedStyle(label).color);
        const painted = over(`rgba(${r}, ${g}, ${b}, ${a * opacity})`, background);
        expect.soft(contrast(painted, background), `${label.textContent} pressed in ${scheme}`).toBeGreaterThanOrEqual(4.5);
        // iOS has no ripple: the pressed action must still show it was touched. The content
        // scales, from the children function; the button's box stays put (TG-150).
        let scaled = '';
        for (let node: HTMLElement | null = label; node && node !== button; node = node.parentElement) {
          scaled += ` ${getComputedStyle(node).transform}`;
        }
        expect.soft(scaled, `${label.textContent} pressed feedback`).toContain('scale(0.96)');
        expect.soft(getComputedStyle(button).transform, `${label.textContent} box`).not.toContain('scale');
      } finally {
        await act(async () => {
          button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
        });
      }
    }
  } finally {
    await screen.unmount();
    themeStore.setState({ resolvedScheme: originalScheme });
  }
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
