// ============================================================
// Where a screen ends at the bottom (TG-99).
//
// Screen wrapped everything in a SafeAreaView that padded all four edges, so on
// an iPhone the scrolling content stopped 34 pt above the bottom edge: the last
// card lost its corners and a band of background stayed under it. A scroll
// screen now runs to the edge and its content ends with the inset; a fixed
// layout keeps the bottom edge, so a button at its foot stays above the home
// indicator; a screen that passes `edges` handles the bottom itself.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { Text } from 'react-native';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { renderScreen } from '@tricigo/screen-test/dom';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { contentEndPadding, onlyVerticalScrollView, screenSafeAreaPadding, verticalScrollViews } from '@tricigo/screen-test/layout';

const HOME_INDICATOR = 34;

beforeEach(() => {
  setSafeAreaInsets({ top: 59, bottom: HOME_INDICATOR });
});

describe('Screen at the bottom edge', () => {
  it('lets a scroll screen reach the bottom edge and ends its content with the inset', async () => {
    await renderScreen(() => (
      <Screen scroll>
        <Text>Última tarjeta</Text>
      </Screen>
    ));

    expect(screenSafeAreaPadding()).toMatchObject({ top: 59, bottom: 0 });
    expect(contentEndPadding(onlyVerticalScrollView())).toBe(HOME_INDICATOR);
  });

  it('keeps the bottom edge for a fixed layout, so its bottom button stays above the home indicator', async () => {
    await renderScreen(() => (
      <Screen>
        <Text>Siguiente</Text>
      </Screen>
    ));

    expect(screenSafeAreaPadding()).toMatchObject({ top: 59, bottom: HOME_INDICATOR });
    expect(verticalScrollViews()).toEqual([]);
  });

  it('adds nothing at the bottom when the screen handles it through edges', async () => {
    await renderScreen(() => (
      <Screen scroll edges={SCREEN_EDGES_NO_BOTTOM}>
        <Text>Encima de la barra de pestañas</Text>
      </Screen>
    ));

    expect(screenSafeAreaPadding()).toMatchObject({ top: 59, bottom: 0 });
    expect(contentEndPadding(onlyVerticalScrollView())).toBe(0);
  });

  it('adds nothing on a device without a bottom inset', async () => {
    setSafeAreaInsets({ top: 24 });
    await renderScreen(() => (
      <Screen scroll>
        <Text>Sin barra de inicio</Text>
      </Screen>
    ));

    expect(screenSafeAreaPadding()).toMatchObject({ top: 24, bottom: 0 });
    expect(contentEndPadding(onlyVerticalScrollView())).toBe(0);
  });
});
