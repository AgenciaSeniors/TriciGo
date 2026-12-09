/**
 * QR reading for browsers without a BarcodeDetector of their own (Safari on
 * iPhone, Chrome on Windows): the `barcode-detector` ponyfill, which runs ZXing
 * compiled to WebAssembly. Only ./qrDetector imports this file, with a dynamic
 * import, so the ponyfill (about 60 KB) and the 1 MB .wasm are downloaded
 * only by those browsers and only on the scanner page.
 *
 * The library fetches its .wasm from the jsDelivr CDN by default. The site's
 * Content-Security-Policy does not allow that origin (connect-src), and the
 * scanner should not depend on a third party, so the file is served from this
 * site instead: webpack emits it as a hashed asset under /_next/static/media
 * from the `new URL(..., import.meta.url)` below.
 *
 * The .wasm must be the build the ponyfill's bundled glue code expects: both
 * versions are pinned in apps/web/package.json, and
 * src/__tests__/giftQrScanner.test.ts compares the file's SHA-256 with the one
 * the ponyfill was built for.
 */

import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';

const ZXING_READER_WASM = new URL('zxing-wasm/reader/zxing_reader.wasm', import.meta.url).href;

export async function createZxingQrDetector() {
  await prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? ZXING_READER_WASM : prefix + path),
    },
    fireImmediately: true,
  });
  return new BarcodeDetector({ formats: ['qr_code'] });
}
