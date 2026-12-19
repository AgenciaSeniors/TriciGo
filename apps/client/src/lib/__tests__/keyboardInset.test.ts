import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { keyboardInset, keyboardOverlap, keyboardTopNow } from '@tricigo/ui/keyboardInset';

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

// TG-327: the saved place editor's inset is what the keyboard covers of the
// sheet's root as measured now, from the keyboard frame and the root's frame
// in the window. No resting height and no space kept back for the sheet.
describe('sheetKeyboardInset', () => {
  it('reserves the whole keyboard when the window was not resized', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 300, keyboardTop: 500, rootBottom: 800 })).toBe(300);
  });

  // R1-01 (cross-review round 2): a 200 dp floor left 52 dp of the form under
  // a 240 dp keyboard on a 360 dp window.
  it('reserves everything the keyboard covers on a short window, with no floor', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 240, keyboardTop: 120, rootBottom: 360 })).toBe(240);
  });

  it('reserves only the overlap left after a partial or full resize', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 300, keyboardTop: 500, rootBottom: 700 })).toBe(200);
    expect(sheetKeyboardInset({ keyboardHeight: 300, keyboardTop: 500, rootBottom: 500 })).toBe(0);
  });

  it('never reserves more than the keyboard (the nav bar is the safe-area padding)', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 275, keyboardTop: 501, rootBottom: 800 })).toBe(275);
  });

  it('reserves the whole keyboard without both frames, and nothing without a keyboard', async () => {
    const { sheetKeyboardInset } = await import('@tricigo/ui/keyboardInset');
    expect(sheetKeyboardInset({ keyboardHeight: 300, keyboardTop: 500, rootBottom: null })).toBe(300);
    expect(sheetKeyboardInset({ keyboardHeight: 300, keyboardTop: null, rootBottom: 800 })).toBe(300);
    expect(sheetKeyboardInset({ keyboardHeight: 0, keyboardTop: 500, rootBottom: 800 })).toBe(0);
  });
});

// TG-327, cross-review round 3 (R1-01): a rotation sends no new keyboardDidShow.
describe('keyboardTopNow', () => {
  it('keeps the last keyboard frame at the same distance from the bottom of the rotated screen', () => {
    expect(keyboardTopNow({ top: 500, screenHeightThen: 800, screenHeightNow: 360 })).toBe(60);
  });
  it('is the reported top while the screen height is the same', () => {
    expect(keyboardTopNow({ top: 500, screenHeightThen: 800, screenHeightNow: 800 })).toBe(500);
  });
  it('is the reported top when a screen height is unknown, and null without a frame', () => {
    expect(keyboardTopNow({ top: 500, screenHeightThen: 0, screenHeightNow: 360 })).toBe(500);
    expect(keyboardTopNow({ top: null, screenHeightThen: 800, screenHeightNow: 360 })).toBeNull();
  });
});
