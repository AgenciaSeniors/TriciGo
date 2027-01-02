// ============================================================
// What of an address may reach PostHog (lib/analyticsPrivacy.ts), TG-16: the
// page as its route and the campaign, and nothing else, in any encoding.
// ============================================================

import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CaptureResult } from 'posthog-js';
import { ROUTES, cleanCampaign, cleanEvent, cleanPath, cleanUrl } from '../lib/analyticsPrivacy';

// Made-up values, put together at run time: written whole, the secret scan of CI takes them for keys.
const TOKEN = ['42f8bcff025a798f', '46d763068ff8c312', '38b75cabc3717b70', 'e8502648afc3f541'].join('');
const ID = '7d1f0c52-0b1e-4c55-9a3b-5f2f6f1f2a10';

describe('the list of pages', () => {
  it('is the pages of src/app', () => {
    const app = join(__dirname, '../app');
    const pages = readdirSync(app, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replace(/\\/g, '/'))
      .filter((file) => /(^|\/)page\.tsx$/.test(file))
      .map((file) => `/${file.replace(/\/?page\.tsx$/, '')}`);
    expect([...ROUTES].sort()).toEqual(pages.sort());
  });
});

describe('cleanPath', () => {
  it.each([
    ['/', '/'],
    ['/blog/', '/blog'],
    ['/blog/mover-equipaje-en-triciclo', '/blog/mover-equipaje-en-triciclo'],
    ['/transporte/la-habana/centro-habana', '/transporte/la-habana/centro-habana'],
    ['/transporte/aeropuerto-la-habana/varadero', '/transporte/aeropuerto-la-habana/varadero'],
    [`/track/share/${TOKEN}`, '/track/share/[token]'],
    [`/track/share/${TOKEN}?x=${TOKEN}#${TOKEN}`, '/track/share/[token]'],
    [`/track/${ID}`, '/track/[id]'],
    [`/rides/${ID}/dispute`, '/rides/[id]/dispute'],
    ['/gift/ABCD1234', '/gift/[code]'],
    ['/refer/ANA2026', '/refer/[code]'],
    // The old links of a shared trip and of a delivery, redirected to /track/share (next.config.ts).
    [`/ride/share/${TOKEN}`, '/[other]'],
    [`/delivery/${TOKEN}`, '/[other]'],
    [`/%74rack/%73hare/${TOKEN}`, '/track/share/[token]'],
    [`/track%2Fshare%2F${TOKEN}`, '/[other]'],
    [`/blog/%34${TOKEN}%ZZ`, '/blog/[slug]'],
    ['/blog/Ana@example.com', '/blog/[slug]'],
  ])('%s is sent as %s', (path, sent) => {
    expect(cleanPath(path)).toBe(sent);
  });
});

describe('cleanUrl', () => {
  it.each([
    [`https://tricigo.com/auth/email-confirmed?token=%34${TOKEN.slice(1)}`, 'https://tricigo.com/auth/email-confirmed'],
    [`https://tricigo.com/auth/email-confirmed?%74oken=${TOKEN}&utm_source=correo`, 'https://tricigo.com/auth/email-confirmed?utm_source=correo'],
    ['https://tricigo.com/auth/callback#access_token=eyJ.secret&refresh_token=r1', 'https://tricigo.com/auth/callback'],
    [`https://www.tricigo.com/login?return=%2Ftrack%2F${ID}&ref=ANA2026`, 'https://www.tricigo.com/login'],
    [`https://tricigo.com/wallet?intent=${ID}&status=ok`, 'https://tricigo.com/wallet'],
    ['https://tricigo.com/?utm_campaign=verano_2026&gclid=abc', 'https://tricigo.com/?utm_campaign=verano_2026'],
    [`https://user:pass@www.google.com/url?q=${TOKEN}`, 'https://www.google.com/'],
    [`https://tricigo.com.evil.example/track/${ID}`, 'https://tricigo.com.evil.example/'],
    [`http://[broken/${TOKEN}`, '[url]'],
  ])('%s is sent as %s', (url, sent) => {
    expect(cleanUrl(url)).toBe(sent);
  });
});

describe('cleanCampaign', () => {
  it('keeps the name of a campaign and drops what can be a secret or a person', () => {
    for (const name of ['facebook', 'verano_2026', 'Día de las madres', 'triciclo + habana']) expect(cleanCampaign(name)).toBe(name);
    for (const other of ['', TOKEN, `%34${TOKEN}`, ID, 'ana@example.com', 'https://tricigo.com/x', 'a'.repeat(101)]) {
      expect(cleanCampaign(other)).toBeNull();
    }
  });
});

describe('cleanEvent', () => {
  it('cleans every address in the event by its value, whatever the property', () => {
    const page = `https://tricigo.com/track/share/${TOKEN}`;
    const out = cleanEvent({
      uuid: 'u',
      event: '$pageview',
      properties: {
        $current_url: page,
        $pathname: `/track/share/${TOKEN}`,
        $referrer: `https://tricigo.com/auth/email-confirmed?token=%34${TOKEN.slice(1)}`,
        $referring_domain: 'tricigo.com',
        $session_entry_url: page,
        $session_entry_utm_content: TOKEN,
        $session_entry_ph_keyword: 'taxi para ana',
        utm_source: 'correo',
        utm_term: `%34${TOKEN.slice(1)}`,
        title: 'TriciGo',
        a_new_property: [{ message: `Failed to open ${page} twice` }],
        $screen_width: 390,
      },
      $set_once: { $initial_current_url: page, $initial_utm_term: TOKEN, $initial_referrer: '$direct' },
    } as CaptureResult);
    expect(JSON.stringify(out)).not.toContain(TOKEN.slice(1));
    expect(out.properties).toEqual({
      $current_url: 'https://tricigo.com/track/share/[token]',
      $pathname: '/track/share/[token]',
      $referrer: 'https://tricigo.com/auth/email-confirmed',
      $referring_domain: 'tricigo.com',
      $session_entry_url: 'https://tricigo.com/track/share/[token]',
      utm_source: 'correo',
      title: 'TriciGo',
      a_new_property: [{ message: 'Failed to open [url] twice' }],
      $screen_width: 390,
    });
    expect(out.$set_once).toEqual({ $initial_current_url: 'https://tricigo.com/track/share/[token]', $initial_referrer: '$direct' });
  });
});
