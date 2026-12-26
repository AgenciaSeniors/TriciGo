// ============================================================
// The driver's screens reach the bottom edge (TG-99).
//
// Screen padded the iPhone's home indicator with a 34 pt band, so lists stopped
// above it: the cream box ended early with a strip of the Screen's background
// under it, the Apple button of the login and "Siguiente" of the sign-up showed
// cut. Each kind of screen is checked once:
//   - a list of its own (the login's ScrollView, the privacy text): the Screen
//     leaves the bottom to the list, which ends with the inset;
//   - a scroll screen with a cream box (Edit profile): the box reaches the edge
//     and carries the inset;
//   - a tab (My trips): the tab bar covers the home indicator, nothing is added;
//   - a scroll screen under the sign-up's header (Documents, Review): the scroll runs to the
//     edge and its content carries the inset;
//   - a fixed layout (the review wait): keeps the bottom edge.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import {
  contentEndPadding,
  screenSafeAreaPadding,
  scrollViewHolding,
  verticalScrollViews,
} from '@tricigo/screen-test/layout';
import { cubanLight } from '@tricigo/theme';
import LoginScreen from '../../../app/(auth)/login';
import PrivacyScreen from '../../../app/profile/privacy';
import EditProfileScreen from '../../../app/profile/edit';
import TripsScreen from '../../../app/(tabs)/trips';
import PendingScreen from '../../../app/onboarding/pending';
import DocumentsScreen from '../../../app/onboarding/documents';
import ReviewScreen from '../../../app/onboarding/review';
import VehiclesScreen from '../../../app/profile/vehicles';

vi.mock('react-native-webview', () => ({ WebView: () => null }));

const HOME_INDICATOR = 34;

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  setSafeAreaInsets({ top: 59, bottom: HOME_INDICATOR });
});

/** The cream box of a driver screen (palette.bg.paper), outermost first. */
function creamBoxes(): HTMLElement[] {
  const cream = cubanLight.bg.paper.toLowerCase();
  return Array.from(document.body.querySelectorAll<HTMLElement>('div')).filter((el) => {
    const rgb = window.getComputedStyle(el).backgroundColor;
    return rgb === hexToRgb(cream);
  });
}

function hexToRgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

describe('driver screens at the bottom edge', () => {
  it('login: the scroll view runs to the edge and ends with the inset, so the last button shows whole', async () => {
    await renderScreen(LoginScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    expect(contentEndPadding(scrollViewHolding('Enviar código'))).toBe(HOME_INDICATOR);
  });

  it('privacy: the cream box reaches the edge and the text ends with its margin plus the inset', async () => {
    backend.onPath('/rest/v1/cms_content', (req) =>
      restRowsResponse(req, [{ slug: 'privacy', title_es: 'Privacidad', body_es: 'Primer párrafo.\n\nÚltimo párrafo.' }]),
    );
    await renderScreen(PrivacyScreen);
    await waitFor(() => {
      if (!screenText().includes('Último párrafo.')) throw new Error('text not shown yet');
    });

    expect(screenSafeAreaPadding().bottom).toBe(0);
    expect(contentEndPadding(scrollViewHolding('Último párrafo.'))).toBe(48 + HOME_INDICATOR);
    const [box] = creamBoxes();
    expect(box && window.getComputedStyle(box).paddingBottom).toBe('0px');
  });

  it('privacy: while the text loads, the cream box keeps the spinner above the home indicator', async () => {
    backend.onPath('/rest/v1/cms_content', () => new Promise<Response>(() => {}));
    await renderScreen(PrivacyScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    const [box] = creamBoxes();
    expect(box && window.getComputedStyle(box).paddingBottom).toBe(`${HOME_INDICATOR}px`);
    expect(verticalScrollViews()).toEqual([]);
  });

  it('edit profile: the cream box reaches the edge and carries the inset at the end of the scroll', async () => {
    await renderScreen(EditProfileScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    const scrollView = scrollViewHolding(tr('profile.edit_profile'));
    // The Screen adds nothing at the end: the cream box does, so no white band shows under it.
    expect(contentEndPadding(scrollView)).toBe(0);
    const [box] = creamBoxes();
    expect(box && scrollView.contains(box)).toBe(true);
    expect(box && window.getComputedStyle(box).paddingBottom).toBe(`${HOME_INDICATOR}px`);
  });

  it('my vehicles: the cream box reaches the edge and ends with its margin plus the inset', async () => {
    await renderScreen(VehiclesScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    const [box] = creamBoxes();
    expect(box && window.getComputedStyle(box).paddingBottom).toBe(`${32 + HOME_INDICATOR}px`);
  });

  // While the page moved, their button was cut 34 pt above the edge. 24 is Android's gesture bar,
  // and 0 a phone with a home button. The sign-up's header covers the top.
  describe.each([
    ['documents', DocumentsScreen],
    ['review', ReviewScreen],
  ] as const)('sign-up, %s', (_, Step) => {
    it.each([HOME_INDICATOR, 24, 0])('the scroll reaches the edge and its content ends with the inset, once (%i pt)', async (bottom) => {
      setSafeAreaInsets({ top: 59, bottom });
      await renderScreen(Step);

      expect(screenSafeAreaPadding()).toMatchObject({ top: 0, bottom: 0 });
      const [scrollView] = verticalScrollViews();
      const footer = getButton(tr('onboarding.switch_account_prompt', { ns: 'driver' })).parentElement!;
      let end = 0;
      for (let el = footer.parentElement!; el !== scrollView; el = el.parentElement!) {
        end += Number.parseFloat(window.getComputedStyle(el).paddingBottom) || 0;
      }
      expect(end).toBe(bottom);
    });
  });

  it('my trips tab: the cream box runs down to the tab bar, which already covers the home indicator', async () => {
    await renderScreen(TripsScreen);

    expect(screenSafeAreaPadding().bottom).toBe(0);
    const [box] = creamBoxes();
    expect(box && window.getComputedStyle(box).paddingBottom).toBe('0px');
  });

  it('a fixed layout (waiting for review) keeps its buttons above the home indicator', async () => {
    await renderScreen(PendingScreen);

    expect(screenSafeAreaPadding().bottom).toBe(HOME_INDICATOR);
  });
});
