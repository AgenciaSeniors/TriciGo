import { describe, expect, it } from 'vitest';
import { shouldSheetCloseOnBack } from '../sheetBack';

describe('shouldSheetCloseOnBack', () => {
  it.each([
    { name: 'visible keyboard', keyboardVisible: true, keyboardHiddenAt: null, now: 10_000, expected: false },
    { name: 'visible keyboard after an earlier hide', keyboardVisible: true, keyboardHiddenAt: 8_000, now: 10_000, expected: false },
    { name: 'hidden 100 ms ago', keyboardVisible: false, keyboardHiddenAt: 9_900, now: 10_000, expected: false },
    { name: 'hidden 2 seconds ago', keyboardVisible: false, keyboardHiddenAt: 8_000, now: 10_000, expected: true },
    { name: 'never opened', keyboardVisible: false, keyboardHiddenAt: null, now: 10_000, expected: true },
    { name: 'hidden 499 ms ago', keyboardVisible: false, keyboardHiddenAt: 9_501, now: 10_000, expected: false },
    { name: 'hidden exactly 500 ms ago', keyboardVisible: false, keyboardHiddenAt: 9_500, now: 10_000, expected: true },
  ])('$name', ({ keyboardVisible, keyboardHiddenAt, now, expected }) => {
    expect(shouldSheetCloseOnBack({ keyboardVisible, keyboardHiddenAt, now })).toBe(expected);
  });
});
