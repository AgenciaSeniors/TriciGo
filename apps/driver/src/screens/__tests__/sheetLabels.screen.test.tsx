// ============================================================
// TG-369: what the driver's sheet says to a screen reader.
//
// @gorhom/bottom-sheet 5.2.8 announces three nodes in English: its background, its content
// ("Bottom Sheet" both) and its handle. The shared stub draws none of them, so this file has its
// own, with the library's defaults for each one (undefined means the default, null means nothing).
// ============================================================

import { act, createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { i18n } from '@tricigo/i18n';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';

vi.mock('@gorhom/bottom-sheet', async () => {
  const React = await import('react');
  const { View, ScrollView } = await import('react-native');
  type Any = Record<string, unknown> & { children?: React.ReactNode };
  const named = (props: Any, label: string, hint?: string) => {
    const pick = (key: string, fallback: unknown) => (props[key] === undefined ? fallback : props[key] ?? undefined);
    return {
      accessible: pick('accessible', true) as boolean,
      accessibilityRole: pick('accessibilityRole', 'adjustable') as 'adjustable',
      accessibilityLabel: pick('accessibilityLabel', label) as string,
      accessibilityHint: pick('accessibilityHint', hint) as string,
      // react-native-web has no hint: kept where the test can read it.
      dataSet: { hint: String(pick('accessibilityHint', hint) ?? '') },
    } as object;
  };
  const Background = (props: Any) => React.createElement(View, { ...named({}, 'Bottom Sheet'), style: props.style as object, testID: 'default-background' });
  const BottomSheetHandle = (props: Any) => React.createElement(
    View,
    { ...named(props, 'Bottom sheet handle', 'Drag up or down to extend or minimize the bottom sheet'), testID: 'handle' },
    React.createElement(View, { testID: 'indicator', style: props.indicatorStyle as object }),
  );
  const Sheet = React.forwardRef<unknown, Any>(function Sheet(props, ref) {
    React.useImperativeHandle(ref, () => ({ snapToIndex: () => undefined }));
    const BackgroundSlot = (props.backgroundComponent ?? Background) as React.ComponentType<Any>;
    const HandleSlot = (props.handleComponent ?? BottomSheetHandle) as React.ComponentType<Any>;
    const Footer = props.footerComponent as React.ComponentType<Any> | undefined;
    return React.createElement(
      View, null,
      React.createElement(BackgroundSlot, { pointerEvents: 'none', style: props.backgroundStyle }),
      React.createElement(HandleSlot, { indicatorStyle: props.handleIndicatorStyle }),
      React.createElement(View, { ...named(props, 'Bottom Sheet'), testID: 'content' }, props.children as React.ReactNode),
      Footer ? React.createElement(Footer, { animatedFooterPosition: { value: 0 } }) : null,
    );
  });
  return {
    default: Sheet, BottomSheetHandle, BottomSheetBackdrop: () => null,
    BottomSheetScrollView: ({ children }: Any) => React.createElement(ScrollView, null, children),
    BottomSheetFooter: ({ children }: Any) => React.createElement(View, null, children),
  };
});

const names = () => Array.from(document.querySelectorAll('[aria-label]')).map(node => node.getAttribute('aria-label'));
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

it.each(['dark', 'light'] as const)('names only the handle, in the app language, also when it changes (%s)', async (theme) => {
  const { Pressable } = await import('react-native');
  await i18n.changeLanguage('es');
  await renderScreen(() => createElement(
    DraggableSheet,
    {
      snapPoints: ['20%', '90%'], theme,
      footer: createElement(Pressable, { accessibilityRole: 'button', onPress: () => {} }, createElement(Text, null, 'Llegué')),
    } as never,
    createElement(Text, null, 'Contenido'),
  ));
  const handle = byId('handle');

  for (const [language, label, hint] of [
    ['es', 'Altura del panel', 'Arrastra hacia arriba o hacia abajo para agrandarlo o achicarlo.'],
    ['en', 'Panel height', 'Drag up or down to make it larger or smaller.'],
    ['pt', 'Altura do painel', 'Arraste para cima ou para baixo para aumentar ou diminuir.'],
  ] as const) {
    await act(async () => { await i18n.changeLanguage(language); });
    expect(names()).toEqual([label]);
    // The same node: the handle is not remounted while a finger may be on it.
    expect(byId('handle')).toBe(handle);
    expect(handle?.dataset.hint).toBe(hint);
  }

  // The content is not one single element for the reader: what it holds is reached on its own.
  expect(byId('content')?.getAttribute('role')).toBeNull();
  expect(byId('content')?.textContent).toContain('Contenido');
  expect(getButton('Llegué')).toBeTruthy();
  expect(byId('default-background')).toBeNull();
  expect(byId('indicator')?.style.backgroundColor).toBeTruthy();
});
