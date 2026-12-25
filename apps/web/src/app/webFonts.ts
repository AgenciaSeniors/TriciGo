import localFont from 'next/font/local';

// Self-hosted Inter (variable font) instead of next/font/google. The
// deployed standalone build was NOT baking the Google fonts into .next/static,
// so the SSR server fetched fonts.gstatic.com at request time on every cold
// start — a big chunk of the GET / latency spikes (Sentry GET / regression, VPS
// investigation 2026-06-20). Bundling the woff2 removes that runtime external
// dependency entirely.
//
// Two files of one family, split like Google Fonts does (TG-135, V19): latin,
// preloaded, and latin-ext, which the browser downloads only for a page with
// those letters (the footer's «Brașov» and «Lungă» fell back to another font).
// next/font/local gives every src of a call the same descriptors, so each
// subset is its own call with its own unicode-range, and both name the same
// font-family. Both files are Inter 4.001, from google/fonts
// ofl/inter/Inter[opsz,wght].ttf, at the text size the apps use (opsz 14) and
// with only the weights the site has (400 to 800); how they were cut is in
// scripts/web-fonts/cut-inter.sh. latin also has the arrows the pages write.
// next/font only takes literals, so the family name is written in both calls.

export const inter = localFont({
  src: './fonts/Inter-latin.woff2',
  weight: '400 800',
  style: 'normal',
  display: 'swap',
  variable: '--font-inter',
  fallback: ['system-ui', 'sans-serif'],
  declarations: [
    { prop: 'font-family', value: "'TriciGo Inter'" },
    {
      prop: 'unicode-range',
      value:
        'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2190-2195, U+2212, U+2215, U+2248, U+FEFF, U+FFFD',
    },
  ],
});

export const interLatinExt = localFont({
  src: './fonts/Inter-latin-ext.woff2',
  weight: '400 800',
  style: 'normal',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--font-inter-latin-ext',
  declarations: [
    { prop: 'font-family', value: "'TriciGo Inter'" },
    {
      prop: 'unicode-range',
      value:
        'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
    },
  ],
});
