import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { keyboardInset, keyboardOverlap } from '@tricigo/ui/keyboardInset';

// R2-07 (QA round 2026-11-17): on Android the keyboard covered the ride chat:
// the messages, the text being typed and the Send button. With edge-to-edge,
// KeyboardAvoidingView misplaces the keyboard. Measured on the emulator: the
// keyboard was 275 dp tall (screenY 501), but the view took its first height
// (800, before the safe-area insets) and compared a position relative to its
// parent with one relative to the screen, so 'height' still left the input
// under the keyboard. The chat now pads itself by the keyboard height Android
// reports.

describe('keyboardInset', () => {
  it('is the keyboard height Android reports, whatever the screen position', () => {
    expect(keyboardInset({ endCoordinates: { height: 275, screenY: 501 } })).toBe(275);
    expect(keyboardInset({ endCoordinates: { height: 274.6, screenY: 800 } })).toBe(275);
  });

  it('is 0 with no keyboard', () => {
    expect(keyboardInset(null)).toBe(0);
    expect(keyboardInset({ endCoordinates: { height: 0, screenY: 800 } })).toBe(0);
    expect(keyboardInset({ endCoordinates: { height: -24, screenY: 800 } })).toBe(0);
  });
});

// TG-150 (iPhone 17, 874 points tall): iOS reports where the keyboard starts on the screen.
describe('keyboardOverlap', () => {
  const event = { endCoordinates: { height: 336, screenY: 538 } };

  it('is what the keyboard covers of a view that ends at `viewBottom` on the screen', () => {
    expect(keyboardOverlap(event, 840)).toBe(302);
    expect(keyboardOverlap(event, 538)).toBe(0);
    expect(keyboardOverlap(event, 400)).toBe(0);
  });

  it('is 0 with no keyboard, also when iOS reports an empty frame (Prefer Cross-Fade Transitions)', () => {
    expect(keyboardOverlap(null, 840)).toBe(0);
    expect(keyboardOverlap({ endCoordinates: { height: 0, screenY: 0 } }, 840)).toBe(0);
  });
});

describe.each(['chat/[rideId].tsx', 'profile/ticket-detail.tsx'])('%s', (file) => {
  const screen = readFileSync(fileURLToPath(new URL(`../../../app/${file}`, import.meta.url)), 'utf8');

  it('keeps its content above the keyboard with KeyboardAwareView', () => {
    expect(screen).toMatch(/<KeyboardAwareView\b/);
    expect(screen).not.toMatch(/<KeyboardAvoidingView\b/);
  });
});

// R1-01 (TG-327 cross-review): the saved place editor reserved the whole
// keyboard even when the system had already shrunk the window, so on a 180 dp
// root with a 180 dp keyboard the padding alone (208) passed the panel cap
// (158.4) and the form had no room left.
describe('sheetKeyboardInset', () => {
  it('reserves the whole keyboard when the window was not resized', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 300, rootHeight: 800, restingHeight: 800 })).toBe(300);
    expect(sheetKeyboardInset({ keyboardHeight: 180, rootHeight: 360, restingHeight: 360 })).toBe(160);
  });

  it('reserves only what is left after a partial resize', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 300, rootHeight: 700, restingHeight: 800 })).toBe(200);
  });

  it('reserves nothing when the system already took the keyboard off the root', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 180, rootHeight: 180, restingHeight: 360 })).toBe(0);
    expect(sheetKeyboardInset({ keyboardHeight: 300, rootHeight: 500, restingHeight: 800 })).toBe(0);
  });

  it('always leaves the minimum space for the sheet, and is 0 without a keyboard', async () => {
    const { sheetKeyboardInset, MIN_SHEET_SPACE } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 180, rootHeight: 180, restingHeight: null })).toBe(0);
    expect(600 - sheetKeyboardInset({ keyboardHeight: 900, rootHeight: 600, restingHeight: null })).toBe(MIN_SHEET_SPACE);
    expect(sheetKeyboardInset({ keyboardHeight: 0, rootHeight: 180, restingHeight: 360 })).toBe(0);
  });
});
