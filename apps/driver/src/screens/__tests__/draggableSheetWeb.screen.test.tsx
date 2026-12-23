// ============================================================
// The sheet's web fallback keeps the pinned action in view (Codex, round 1 of tg78-driver-trip-v7).
//
// On the web, DraggableSheet is a fixed panel at most 85 % high that hides what overflows. The trip
// screen's step action goes in its `footer`: drawn after content taller than the panel, the action
// was cut off and the panel did not scroll. The content now scrolls in its own region and the
// footer sits after it, outside it. jsdom does not lay out, so this test reads the structure and
// the styles react-native-web gives; the measurement in a browser is in the PR.
// ============================================================

import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import { getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { DraggableSheet } from '@tricigo/ui/DraggableSheet';

vi.mock('react-native', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown> & { Platform: Record<string, unknown> }>();
  return { ...original, Platform: { ...original.Platform, OS: 'web', select: (o: Record<string, unknown>) => o.web ?? o.default } };
});

function rows(count: number) {
  return Array.from({ length: count }, (_, i) => createElement(Text, { key: i }, `Fila ${i + 1}`));
}

describe('DraggableSheet on the web', () => {
  it('scrolls the content in its own region and keeps the footer outside it', async () => {
    const onPress = vi.fn();
    const { Pressable } = await import('react-native');
    await renderScreen(() =>
      createElement(
        DraggableSheet,
        {
          snapPoints: ['20%', '90%'],
          footer: createElement(Pressable, { accessibilityRole: 'button', onPress }, createElement(Text, null, 'Llegué al destino')),
        } as never,
        rows(60),
      ),
    );

    const content = document.querySelector('[data-testid="sheet-web-content"]');
    const footer = document.querySelector('[data-testid="sheet-footer"]');
    expect(content).not.toBeNull();
    expect(footer).not.toBeNull();
    // Every row is in the scrolling region, the footer is not.
    expect(content!.textContent).toContain('Fila 60');
    expect(content!.contains(footer)).toBe(false);
    // The footer comes after the content in the same panel.
    expect(content!.parentElement).toBe(footer!.parentElement);
    expect(content!.compareDocumentPosition(footer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The region shrinks to the panel and scrolls; the footer does not shrink.
    expect(getComputedStyle(content!).flexShrink).toBe('1');
    expect(['auto', 'scroll']).toContain(getComputedStyle(content!).overflowY);
    expect(getComputedStyle(footer!).flexShrink).toBe('0');

    await press(getButton('Llegué al destino'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  // TG8-C3-07 (cross-review tg8-map-attribution-c3): the trip summary is scrollable with no
  // footer and its panel is capped for the logo strip: its last actions must scroll into view.
  it('a scrollable sheet without a footer scrolls its content (capped at 312 px)', async () => {
    await renderScreen(() => createElement(DraggableSheet, { snapPoints: ['50%', '90%'], scrollable: true, style: { maxHeight: 312 } } as never, rows(60)));
    const content = document.querySelector('[data-testid="sheet-web-content"]');
    expect(content).not.toBeNull();
    expect(content!.textContent).toContain('Fila 60');
    expect(['auto', 'scroll']).toContain(getComputedStyle(content!).overflowY);
    expect(getComputedStyle(content!).flexShrink).toBe('1');
    expect(document.querySelector('[data-testid="sheet-footer"]')).toBeNull();
    const panel = document.querySelector('[data-testid="sheet-web-panel"]') as HTMLElement;
    expect(getComputedStyle(panel).maxHeight).toBe('312px');
  });

  it('a footer reports its height on the web too (the trip panel needs it to keep its room)', async () => {
    const onFooterHeight = vi.fn();
    const { installFakeLayout, layoutView } = await import('@tricigo/screen-test/layout');
    installFakeLayout();
    await renderScreen(() => createElement(DraggableSheet, {
      snapPoints: ['50%'], scrollable: true, onFooterHeight, footer: createElement(Text, null, 'Acción'),
    } as never, rows(3)));
    const { act } = await import('react');
    await act(async () => { await layoutView(document.querySelector('[data-testid="sheet-footer"]')!, { y: 200, height: 72 }); });
    expect(onFooterHeight).toHaveBeenLastCalledWith(72);
  });

  it('a sheet without a footer draws its content as before', async () => {
    await renderScreen(() => createElement(DraggableSheet, { snapPoints: ['50%'] } as never, rows(3)));
    expect(document.querySelector('[data-testid="sheet-web-content"]')).toBeNull();
    expect(document.body.textContent).toContain('Fila 3');
  });
});
