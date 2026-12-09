// ============================================================
// The web's gift QR scanner (TG-18, point 5): the camera policy, the code a QR
// carries, and the QR reader for browsers without one.
//
// - Permissions-Policy: the site sends camera=() everywhere. Only the scanner,
//   /wallet/gift/scan, may use the camera, and only for this site (self). Each
//   header source is compiled with Next's own buildCustomRoute, as in
//   seoHeaders.test.ts, so a pattern that matches more than it reads fails here.
// - giftCodeFromQr: the app's QR (tricigo://gift/<code>), the web's
//   (https://tricigo.com/gift/<code>) and a plain code give the code; any
//   other QR gives null.
// - The ZXing ponyfill bundles its glue code and fetches a .wasm built for it.
//   The site serves the .wasm of the zxing-wasm package (lib/zxingQrDetector.ts),
//   so both must be the same build: same version, same SHA-256.
// ============================================================

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ZXING_WASM_SHA256, ZXING_WASM_VERSION } from 'barcode-detector/ponyfill';
import nextConfig from '../../next.config';
import { giftCodeFromQr } from '../lib/giftQr';

const require = createRequire(import.meta.url);
const { buildCustomRoute } = require('next/dist/lib/build-custom-route.js') as {
  buildCustomRoute: (type: 'header', route: { source: string }) => { regex: string };
};

type HeaderRule = { source: string; headers: { key: string; value: string }[] };

let rules: HeaderRule[] = [];

async function allRules(): Promise<HeaderRule[]> {
  if (!rules.length) rules = (await nextConfig.headers!()) as HeaderRule[];
  return rules;
}

/** The headers Next sends for `path`: every matching rule, the last one winning per key. */
async function headersFor(path: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const rule of await allRules()) {
    const { regex } = buildCustomRoute('header', rule);
    if (!new RegExp(regex).test(path)) continue;
    for (const h of rule.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
}

/** `camera=(self), microphone=()` → { camera: '(self)', microphone: '()' } */
function directives(policy: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of policy.split(',')) {
    const [name, value] = part.trim().split('=');
    out[name!] = value!;
  }
  return out;
}

const SCANNER = '/wallet/gift/scan';

const OTHER_PAGES = [
  '/',
  '/book',
  '/wallet',
  '/wallet/gift',
  '/wallet/gift/scan/extra',
  '/wallet/gift/scanner',
  '/wallet/gift/scan.txt',
  '/gift/ABC12345',
  '/profile/edit',
  '/track/share/abc123def456abc123def456',
];

describe('camera permission', () => {
  it('the scanner may use the camera, for this site only', async () => {
    const policy = directives((await headersFor(SCANNER))['permissions-policy']!);
    expect(policy.camera).toBe('(self)');
  });

  it('the scanner keeps every other directive of the site', async () => {
    const site = directives((await headersFor('/wallet/gift'))['permissions-policy']!);
    const scanner = directives((await headersFor(SCANNER))['permissions-policy']!);
    const { camera: _siteCamera, ...siteRest } = site;
    const { camera: _scannerCamera, ...scannerRest } = scanner;
    expect(scannerRest).toEqual(siteRest);
    expect(scannerRest.microphone).toBe('()');
  });

  it.each(OTHER_PAGES)('%s keeps the camera blocked', async (path) => {
    const policy = directives((await headersFor(path))['permissions-policy']!);
    expect(policy.camera).toBe('()');
  });

  it('no other rule opens the camera', async () => {
    const opening = (await allRules()).filter((rule) =>
      rule.headers.some(
        (h) => h.key.toLowerCase() === 'permissions-policy' && directives(h.value).camera !== '()',
      ),
    );
    expect(opening.map((r) => r.source)).toEqual([SCANNER]);
  });

  it('the scanner page keeps the rest of the security headers', async () => {
    const headers = await headersFor(SCANNER);
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-robots-tag']).toBe('noindex, nofollow');
  });
});

describe('giftCodeFromQr', () => {
  it.each([
    ['tricigo://gift/ABC12345', 'ABC12345'],
    ['tricigo-driver://gift/ABC12345', 'ABC12345'],
    ['https://tricigo.com/gift/ABC12345', 'ABC12345'],
    ['https://www.tricigo.com/gift/abc12345/', 'ABC12345'],
    ['https://tricigo.com/gift/ABC12345?utm_source=qr', 'ABC12345'],
    ['  abc12345  ', 'ABC12345'],
    ['F3A9C21B07', 'F3A9C21B07'],
  ])('%s gives %s', (raw, code) => {
    expect(giftCodeFromQr(raw)).toBe(code);
  });

  it.each([
    '',
    'https://evil.example/gift/ABC12345',
    'http://tricigo.com/gift/ABC12345',
    'https://tricigo.com/refer/ABC12345',
    'https://tricigo.com/gift/ABC12345/more',
    'tricigo://ride/ABC12345',
    'tricigo://gift/AB1',
    'tricigo://gift/ABC%2012345',
    'ABC12',
    'ABCDEFGHIJKLMNOPQ',
    'WIFI:S:Casa;T:WPA;P:secreto;;',
    'Hola, este no es un código',
  ])('%s is not a gift', (raw) => {
    expect(giftCodeFromQr(raw)).toBeNull();
  });
});

describe('the self-hosted ZXing .wasm', () => {
  const webPackage = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };

  it('is the build the ponyfill was compiled for', () => {
    const wasm = readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'));
    expect(createHash('sha256').update(wasm).digest('hex')).toBe(ZXING_WASM_SHA256);
  });

  it('is pinned to the version the ponyfill depends on', () => {
    const ponyfill = JSON.parse(readFileSync(join(dirname(require.resolve('barcode-detector')), '..', '..', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(webPackage.dependencies['zxing-wasm']).toBe(ZXING_WASM_VERSION);
    expect(ponyfill.dependencies['zxing-wasm']).toBe(ZXING_WASM_VERSION);
    expect(webPackage.dependencies['barcode-detector']).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
