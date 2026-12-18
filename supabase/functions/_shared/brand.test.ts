import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BRAND_HEX, BRAND_RGB } from './brand.ts';
import { ctaButton } from './email-templates/_layout.ts';
import { trustedContactRideStartedHtml } from './email-templates/trusted_contact_ride_started.ts';

// TG-3 (decided 2026-11-27): the emails and PDFs use the same orange as the
// apps, #FF4D00. Before, the emails had #F97316 and the login link email
// #ff6a00, three oranges for one brand. Edge functions run on Deno and cannot
// import @tricigo/theme, so these tests tie brand.ts to the apps' preset and
// keep any other orange literal out of supabase/functions.

const FUNCTIONS_DIR = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = join(FUNCTIONS_DIR, '..', '..');

const require = createRequire(import.meta.url);
const preset = require(join(REPO_ROOT, 'packages', 'theme', 'tailwind-preset.js')) as {
  theme: { extend: { colors: { primary: Record<string, string> } } };
};
const appPrimary = preset.theme.extend.colors.primary;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path);
    if (!/\.(ts|tsx|js|html)$/.test(entry.name)) return [];
    if (/\.test\.ts$/.test(entry.name)) return [];
    return [path];
  });
}

/** True for any saturated orange: hue 10..32 degrees (amber, ~38, is not one), as #F97316, #ff6a00, #EA580C or #FF4D00. */
function isOrange(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return false;
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  if (max !== r) return false;
  const hue = (60 * ((g - b) / d) + 360) % 360;
  return hue >= 10 && hue <= 32 && s >= 0.6 && l >= 0.3 && l <= 0.75;
}

// Light orange tints from the old Tailwind orange scale: use BRAND_HEX.primaryLight.
const OLD_TINTS = new Set(['#FFF7ED', '#FFEDD5', '#FED7AA']);

describe('brand orange', () => {
  it('is the apps orange scale', () => {
    expect(BRAND_HEX.primary).toBe(appPrimary['500']);
    expect(BRAND_HEX.primary).toBe('#FF4D00');
    expect(BRAND_HEX.primaryDark).toBe(appPrimary['600']);
    expect(BRAND_HEX.primaryLight).toBe(appPrimary['50']);
  });

  it('gives the PDFs the same orange', () => {
    const [r, g, b] = BRAND_RGB.primary;
    expect([r, g, b].map((c) => Math.round(c * 255))).toEqual([0xff, 0x4d, 0x00]);
  });

  it('recognizes the oranges it has to keep out', () => {
    for (const hex of ['#F97316', '#ff6a00', '#EA580C', '#FB923C', '#FF4D00', '#E64400']) {
      expect(isOrange(hex), hex).toBe(true);
    }
    for (const hex of ['#FFF3ED', '#DC2626', '#16A34A', '#0F172A', '#FFFFFF', '#F59E0B']) {
      expect(isOrange(hex), hex).toBe(false);
    }
  });

  it('is written only in brand.ts', () => {
    const found: string[] = [];
    for (const file of sourceFiles(FUNCTIONS_DIR)) {
      const rel = relative(FUNCTIONS_DIR, file).split(sep).join('/');
      if (rel === '_shared/brand.ts') continue;
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
        if (isOrange(match[0]) || OLD_TINTS.has(match[0].toUpperCase())) found.push(`${rel}: ${match[0]}`);
      }
    }
    expect(found).toEqual([]);
  });
});

/** WCAG relative luminance of a #RRGGBB colour. */
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(((n >> 16) & 255) / 255) + 0.7152 * lin(((n >> 8) & 255) / 255) + 0.0722 * lin((n & 255) / 255);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Eduardo, 2026-12-12 (TG-3): text on an orange button or pill is black, as on the web (TG-57).
describe('text on the brand orange', () => {
  it('reaches 4.5:1, which white does not', () => {
    expect(contrast(BRAND_HEX.onPrimary, BRAND_HEX.primary)).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#FFFFFF', BRAND_HEX.primary)).toBeLessThan(4.5);
  });

  it('is what the button and the live-tracking pill use', () => {
    const button = ctaButton('Entrar', 'https://tricigo.com/');
    expect(button).toContain(`color: ${BRAND_HEX.onPrimary}`);
    expect(button).not.toMatch(/color:\s*#fff(fff)?\b/i);
    const pill = trustedContactRideStartedHtml({ contact_name: 'Ana', rider_name: 'Luis', share_url: 'https://tricigo.com/track/share/x' })
      .match(/<span[^>]*>\s*Seguimiento en vivo/)?.[0] ?? '';
    expect(pill).toContain(`color: ${BRAND_HEX.onPrimary}`);
  });
});
