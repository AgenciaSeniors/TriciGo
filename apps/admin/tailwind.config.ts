import type { Config } from 'tailwindcss';
import tricigoPreset from '@tricigo/theme/tailwind-preset';

/**
 * The sizes of the panel's titles, and the only place that decides them: a title never writes
 * `text-[26px]`, and textSizes.test.ts fails if one does. In rem, so that they grow with the text
 * size of the browser (WCAG 1.4.4). A page title also stops at 11 % of the width of the screen: with
 * the text at 200 % on a phone, «Automatización» at its full 60 px was wider than the screen. At the
 * normal text size no page reaches that limit, from 320 px. Without a line height, as the pixels
 * they replace: a title keeps the one it inherits.
 */
const page = (rem: number) => `min(${rem}rem, 11vw)`;
/** The line of a size that stops: the same proportion before and after the limit. */
const line = (rem: number, size: number) => ({ lineHeight: `min(${rem}rem, ${((11 * rem) / size).toFixed(2)}vw)` });
const TITLE_SIZES = {
  eyebrow: '0.625rem', // 10 px at the browser's normal size
  'eyebrow-lg': '0.6875rem', // 11
  'title-xs': '0.8125rem', // 13
  'title-sm': '0.875rem', // 14
  title: '0.9375rem', // 15
  'title-md': '1.0625rem', // 17
  'title-lg': '1.125rem', // 18
  page: page(1.625), // 26
  'page-md': page(1.75), // 28
  'page-lg': page(1.875), // 30
  'page-xl': page(2.25), // 36
  // Tailwind's own, used by other page titles and by large figures: the same limit.
  '2xl': [page(1.5), line(2, 1.5)], // 24
  '3xl': [page(1.875), line(2.25, 1.875)], // 30
} satisfies NonNullable<Config['theme']>['fontSize'];

/**
 * The sizes of everything that is not a title, also in rem. The name is what each one measures in
 * pixels at the normal text size of the browser: `text-12.5`. textSizes.test.ts fails with one written
 * in pixels. Without a line height, as the pixels they replace.
 */
const TEXT_SIZES = Object.fromEntries(
  [9, 9.5, 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15].map((px) => [px, `${px / 16}rem`]),
);

const config: Config = {
  darkMode: 'class',
  content: [
    './src/**/*.{ts,tsx}',
  ],
  presets: [tricigoPreset],
  theme: {
    extend: { fontSize: { ...TITLE_SIZES, ...TEXT_SIZES } },
  },
  plugins: [],
};

export default config;
