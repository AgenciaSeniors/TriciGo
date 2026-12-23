// TG-18, point 5. Exercise the local reader on real video frames without
// opening a camera, loading an account or looking up a recipient.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

const web = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const ts = web('typescript');
const { QRCodeSVG } = web('qrcode.react');
const { createElement } = web('react');
const { renderToStaticMarkup } = web('react-dom/server');

const origin = 'https://gift.test';
const wasm = 'zxing-wasm/reader/zxing_reader.wasm';

// Browser module URLs stand in for Next's asset packaging. Only the test
// modules and the pinned reader's local distribution are served.
function assets() {
  const files = new Map();
  for (const name of ['giftQr', 'qrDetector', 'zxingQrDetector']) {
    const source = readFileSync(new URL(`../../apps/web/src/lib/${name}.ts`, import.meta.url), 'utf8');
    const body = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    files.set('/' + name, { contentType: 'text/javascript', body });
  }
  const es = join(dirname(web.resolve('barcode-detector/ponyfill')), '../es');
  for (const name of readdirSync(es).filter((name) => name.endsWith('.js'))) {
    files.set('/reader/' + name, { contentType: 'text/javascript', body: readFileSync(join(es, name)) });
  }
  files.set('/' + wasm, { contentType: 'application/wasm', body: readFileSync(web.resolve(wasm)) });
  files.set('/', {
    contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"barcode-detector/ponyfill":"/reader/ponyfill.js"}}</script>',
  });
  return files;
}

test('the web gift scanner can read a video without a native QR reader', { timeout: 30000 }, async (t) => {
  const files = assets();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const unexpected = [];
  let wasmLoads = 0;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const resource = url.origin === origin && files.get(url.pathname);
    if (!resource) {
      unexpected.push(url.href);
      return route.abort();
    }
    if (url.pathname === '/' + wasm) wasmLoads++;
    return route.fulfill(resource);
  });
  await page.goto(origin);
  await page.evaluate(async () => {
    Object.defineProperty(window, 'BarcodeDetector', { value: undefined });
    const { createQrDetector } = await import('/qrDetector');
    window.reader = await createQrDetector();
    if (!window.reader) throw new Error('Could not load the local QR reader');
  });
  assert.equal(wasmLoads, 1);
  for (const [payload, expected] of [
    ['tricigo://gift/QA321ABC', 'QA321ABC'],
    ['tricigo-driver://gift/AB654CDE', 'AB654CDE'],
    ['https://tricigo.com/gift/abc12345', 'ABC12345'],
    ['tricigo://ride/QA321ABC', null],
  ]) {
    await t.test(payload, async () => {
      const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: payload, size: 150, xmlns: 'http://www.w3.org/2000/svg' }));
      const result = await page.evaluate(async (svg) => {
        const { giftCodeFromQr } = await import('/giftQr');
        const image = new Image();
        image.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 200;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, 200, 200);
        ctx.drawImage(image, 25, 25);
        const video = document.createElement('video');
        video.muted = true;
        video.srcObject = canvas.captureStream(10);
        try {
          await video.play();
          const raw = await window.reader.detect(video);
          return { raw, codes: raw.map(giftCodeFromQr) };
        } finally {
          video.srcObject.getTracks().forEach((track) => track.stop());
        }
      }, svg);
      assert.deepEqual(result, { raw: [payload], codes: [expected] });
    });
  }
  assert.deepEqual(unexpected, []);
});
