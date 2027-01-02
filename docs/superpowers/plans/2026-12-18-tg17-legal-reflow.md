# TG-17 · Read legal pages at narrow widths

1. Measure the server-rendered legal page bodies at 320, 360 and 1366
   CSS pixels with normal and doubled root text. Use the four static pages
   plus synthetic plain-text and HTML CMS examples. Exercise both stored
   themes and both system themes with the real typography and global CSS.
2. Add regression tests for reproduced failures before changing the shared
   layout. Keep the text, section targets, numbering, sanitizer and data
   sources unchanged. Do not suppress overflow by cropping the document.
3. Repeat the measurements, check keyboard targets and visibility, and run
   focused and web tests, lint, types and a local build. Record browser
   evidence separately from device and post-deployment checks.

## Results

All three tests in legalReflow.test.tsx failed on cc2c5d23 with an
empty overflowWrap value. All three passed with the layout change.
The web suite passed 1,456 tests. Type checking and the Next.js build
passed. Lint reported 19 warnings in unchanged files and no errors.

See [the browser comparison](../../qa/tg17/legal/README.md) for the
fixtures, widths, theme combinations, screenshots and remaining checks.
