// A title that breaks a word in two is hard to read: at 200 % text on a 320 dp phone the shared
// header drew «condicione / s» (QA, 23/12/2026). Beside the back button a 320 dp phone leaves
// 228 dp for the title, so there the text size stops growing before the longest word breaks.
import { createElement, type ComponentType } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { HEADER_TITLE_INSET, ScreenHeader } from '@tricigo/ui/ScreenHeader';

const phone = vi.hoisted(() => ({ width: 360, titleCap: undefined as number | undefined, titleLines: undefined as number | undefined }));
vi.mock('react-native', async (orig) => {
  const RN = await orig<Record<string, unknown>>();
  const Text = RN.Text as ComponentType<Record<string, unknown>>;
  return {
    ...RN,
    useWindowDimensions: () => ({ width: phone.width, height: 640, scale: 2, fontScale: 2 }),
    // react-native-web drops maxFontSizeMultiplier.
    Text: (props: Record<string, unknown>) => {
      if (props.accessibilityRole === 'header') {
        phone.titleCap = props.maxFontSizeMultiplier as number;
        phone.titleLines = props.numberOfLines as number | undefined;
      }
      return createElement(Text, props);
    },
  };
});

/** Width at 24 pt of the longest words of the apps' titles, in Bricolage Grotesque Bold with the
 *  title's letter spacing (measured on the font file). */
const LONGEST = { 'Configurações': 164.8, Notificaciones: 163.2, 'Configuración': 159.5, condiciones: 137.1 };
const GUTTERS = 40;

beforeEach(() => { phone.titleCap = undefined; });

const capAt = async (width: number, onBack?: () => void) => {
  phone.width = width;
  await renderScreen(ScreenHeader, { title: 'Configuración', onBack });
  return phone.titleCap!;
};

it.each([320, 340, 360, 412])('keeps the longest title words whole beside the back button at %i dp', async (width) => {
  const cap = await capAt(width, () => undefined);
  for (const [word, at24] of Object.entries(LONGEST)) {
    expect.soft(at24 * cap, word).toBeLessThanOrEqual(width - GUTTERS - HEADER_TITLE_INSET);
  }
  // Large text still grows the title: this is a limit, not a fixed size.
  expect(cap).toBeGreaterThanOrEqual(1.3);
});

it('keeps the usual limit where the word fits: a wider phone, or no back button', async () => {
  expect(await capAt(360, () => undefined)).toBe(1.6);
  expect(await capAt(320)).toBe(1.6);
});

// «Términos y Condiciones de Servicio» takes three lines on a 320 dp phone with large text, and its page says it
// nowhere else. Only a page that also says the whole text asks for a cut: the subject of a ticket (review of TG-104).
it.each(['Términos y Condiciones de Servicio', 'REEMBOLSO NO PROCESADO'])('a title of ours is never cut: %s', async (title) => {
  phone.width = 320;
  await renderScreen(ScreenHeader, { title, onBack: () => undefined });
  expect(phone.titleLines).toBeUndefined();
  await renderScreen(ScreenHeader, { title, onBack: () => undefined, titleLines: 2 });
  expect(phone.titleLines).toBe(2);
});
