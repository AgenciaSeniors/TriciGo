import { Platform } from 'react-native';

/**
 * The text of a field of one line: `text-base`, and on an iPhone the same size without its line height.
 * An iPhone puts a line taller than the font at the bottom of the field, and cut the letters while the
 * person wrote. 14 and 21 points are `text-base` in the two apps, where a rem is 14.
 *
 * `padding` is what the field adds over and under its text: iOS counts it in `minHeight`.
 */
export function oneLineText(padding = 0): { className: string; style: { fontSize: number; minHeight: number } | undefined } {
  return Platform.OS === 'ios'
    ? { className: '', style: { fontSize: 14, minHeight: 21 + padding } }
    : { className: 'text-base', style: undefined };
}
