// ============================================================
// An amount that shrinks to fit never ends up at 4 points on an iPhone (TG-150).
//
// Seen on the simulator: "2,251 TriciCoin" came out as a smudge with room to spare. To fit a text,
// React Native (NSTextStorage+FontScaling) asks for its height too, and a fixed line height does not
// get smaller with the font: when the pixel grid rounded the box a fraction below the line, no size
// "fitted" and it took the smallest one, 4 points. The box is now one point taller than the line.
// jsdom draws no text: the test reads the box; the amount was checked on the simulator.
// ============================================================

import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Platform } from 'react-native';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { Text } from '@tricigo/ui/Text';

const os = Platform.OS;
afterEach(() => { (Platform as { OS: string }).OS = os; });

async function minHeight(props: Record<string, unknown>) {
  await renderScreen(() => createElement(Text, props as never, '2,251 TriciCoin'));
  return getComputedStyle(getByText('2,251 TriciCoin')).minHeight;
}

const amount = { numberOfLines: 1, adjustsFontSizeToFit: true };

describe('Text with adjustsFontSizeToFit', () => {
  it.each([
    ['its own line height', { style: { fontSize: 42, lineHeight: 48 } }, '49px'],
    ["the variant's line height", { variant: 'numberMono' }, '21px'],
    ['the line height Text gives a bigger font', { variant: 'numberMono', style: { fontSize: 17 } }, '23px'],
  ])('on iOS its box is one point taller than the line: %s', async (_name, props, expected) => {
    (Platform as { OS: string }).OS = 'ios';
    expect(await minHeight({ ...amount, ...props })).toBe(expected);
  });

  it('a text that does not shrink stays as it was', async () => {
    (Platform as { OS: string }).OS = 'ios';
    expect(await minHeight({ style: { fontSize: 42, lineHeight: 48 } })).not.toBe('49px');
  });

  it('Android stays as it was', async () => {
    expect(await minHeight({ ...amount, style: { fontSize: 42, lineHeight: 48 } })).not.toBe('49px');
  });
});
