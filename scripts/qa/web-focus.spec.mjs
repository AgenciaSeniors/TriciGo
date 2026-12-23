// TG-14. Nothing covers what has the focus: not the sticky header, not the cookie notice, not the
// edge of the window. It walks each public page with Tab and with Shift+Tab, and follows the
// anchors, against a served build of the web:
//
//   WEB_QA_PORT=3103 pnpm exec playwright test scripts/qa/web-focus.spec.mjs --fully-parallel --workers=4
//
// WEB_QA_PATHS (comma separated) walks other pages, for example a blog post of the database behind
// that build. See docs/qa/web-desktop.md.
import { test, expect, chromium } from '@playwright/test';

const origin = `http://127.0.0.1:${Number(process.env.WEB_QA_PORT || 3103)}`;
const paths = process.env.WEB_QA_PATHS?.split(',') ?? [
  '/', '/blog', '/terms', '/privacy', '/cookies', '/aml', '/refunds', '/delivery-policy', '/contact', '/conductores',
  '/empresas', '/triciclo', '/mensajeria', '/transporte', '/transporte/la-habana', '/transporte/aeropuerto-la-habana',
  '/uber-cuba', '/no-existe',
];
const views = [[360, 800], [768, 1024], [1366, 850]];
const states = [
  { name: 'text at 100 %' },
  { name: 'text at 200 %', font: 32 },
  { name: 'cookie notice open', cookies: 'open' },
  { name: 'cookie notice open, text at 200 %', cookies: 'open', font: 32 },
  { name: 'forced colours', forcedColors: 'active' },
];

/** The size of the text is a setting of the browser, so each one is its own browser. */
const browsers = {};
const browserAt = (font) =>
  (browsers[font] ??= chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: [`--blink-settings=defaultFontSize=${font}`],
  }));

test.afterAll(async () => {
  for (const browser of Object.values(browsers)) await (await browser).close();
});

async function open(path, { view, font = 16, cookies = 'answered', ...options }) {
  const context = await (await browserAt(font)).newContext({
    viewport: { width: view[0], height: view[1] }, locale: 'es-CU', reducedMotion: 'reduce', ignoreHTTPSErrors: true, ...options,
  });
  // Only the build under test: no database, analytics or images from other sites.
  await context.route((url) => url.origin !== origin, (route) => route.abort());
  if (cookies === 'answered') {
    await context.addInitScript(() => localStorage.setItem('tricigo_cookie_consent', JSON.stringify({ choice: 'essential', v: 1, at: '2026-12-23T00:00:00.000Z' })));
  }
  const page = await context.newPage();
  await page.goto(origin + path, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  if (cookies === 'open') await expect(page.getByRole('region', { name: 'Aviso de cookies' })).toBeVisible();
  return page;
}

/** The control with the focus and the room it has, once the page stopped scrolling. */
const look = () => new Promise((resolve) => {
  let y = -1, still = 0;
  const wait = () => {
    still = Math.abs(scrollY - y) < 0.5 ? still + 1 : 0;
    y = scrollY;
    if (still < 2) return requestAnimationFrame(wait);
    const el = document.activeElement;
    if (!el || el === document.body) return resolve(null);
    const style = getComputedStyle(el);
    const ring = style.outlineStyle === 'none' ? 0 : parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const box = el.getBoundingClientRect();
    const top = document.querySelector('.site-top') ?? document.querySelector('header');
    const notice = document.querySelector('[role="region"][aria-label="Aviso de cookies"]');
    const floats = notice && getComputedStyle(notice).position === 'fixed';
    return resolve({
      name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50),
      ring,
      top: box.top - ring,
      bottom: box.bottom + ring,
      from: top.contains(el) ? 0 : top.getBoundingClientRect().bottom,
      to: floats && !notice.contains(el) ? notice.getBoundingClientRect().top : document.documentElement.clientHeight,
    });
  };
  requestAnimationFrame(wait);
});

/** What is wrong with a stop, or nothing. A control taller than its room (a blog card with the text
 *  at 200 %) cannot show whole: it must fill the room, which is what the browser does. */
function problem(stop) {
  if (!stop.ring) return `«${stop.name}» shows no focus outline`;
  const under = stop.from - stop.top;
  const low = stop.bottom - stop.to;
  if (stop.bottom - stop.top > stop.to - stop.from) {
    const starts = under <= 0.5 && stop.top < stop.to - 44;
    return starts || (under > 0 && low >= -0.5) ? null : `«${stop.name}» does not fill its room`;
  }
  if (under > 0.5) return `«${stop.name}» starts ${under.toFixed(1)}px under the header`;
  if (low > 0.5) return `«${stop.name}» ends ${low.toFixed(1)}px too low`;
  return null;
}

async function walk(page, key) {
  await page.evaluate((back) => {
    document.activeElement?.blur?.();
    scrollTo({ top: back ? document.documentElement.scrollHeight : 0, behavior: 'instant' });
    const at = document.createRange();
    at.selectNodeContents(document.body);
    at.collapse(!back);
    getSelection().removeAllRanges();
    getSelection().addRange(at);
  }, key === 'Shift+Tab');
  const stops = [];
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press(key);
    const stop = await page.evaluate(look);
    if (stop) stops.push(stop);
    else if (stops.length) break;
  }
  return stops;
}

for (const { name, ...state } of states) {
  for (const view of views) {
    for (const path of paths) {
      test(`${path} at ${view.join('x')}, ${name}: every stop is in view`, async () => {
        const page = await open(path, { view, ...state });
        for (const key of ['Tab', 'Shift+Tab']) {
          const stops = await walk(page, key);
          expect(stops.length, 'the header and the footer alone have more').toBeGreaterThan(15);
          expect(stops.map(problem).filter(Boolean), key).toEqual([]);
        }
        await page.context().close();
      });
    }
  }
}

const anchors = [['/terms', 3], ['/cookies', 1], ['/aml', 2], ['/transporte', 'donde'], ['/', 'conductores']];
for (const font of [16, 24, 32]) {
  for (const view of views) {
    for (const [path, which] of anchors) {
      test(`${path} (${which}) at ${view.join('x')}, ${font}px text: an anchor lands under the header`, async () => {
        const page = await open(path, { view, font });
        const link = page.locator('main nav a[href^="#"]').nth(typeof which === 'number' ? which : 0);
        const id = which === 'conductores' ? which : which === 'donde'
          ? await page.locator('main section[id]').first().getAttribute('id')
          : decodeURIComponent((await link.getAttribute('href')).slice(1));
        const gap = () => page.evaluate((target) => {
          const top = document.getElementById(target).getBoundingClientRect().top;
          return top - (document.querySelector('.site-top') ?? document.querySelector('header')).getBoundingClientRect().bottom;
        }, id);
        // From another site or a new tab, before the header was measured.
        await page.goto('about:blank');
        await page.goto(`${origin}${path}#${encodeURIComponent(id)}`, { waitUntil: 'load' });
        await expect.poll(gap, { message: 'opened from its address' }).toBeGreaterThanOrEqual(0);
        expect(await gap()).toBeLessThan(40);
        if (typeof which === 'number') {
          await link.focus();
          await page.keyboard.press('Enter');
          await expect.poll(gap, { message: 'followed from the contents' }).toBeLessThan(40);
          expect(await gap()).toBeGreaterThanOrEqual(0);
        }
        await page.context().close();
      });
    }
  }
}

test('the header keeps the reader where they are, and the offline warning counts as header', async () => {
  const page = await open('/terms', { view: [360, 800] });
  await page.evaluate(() => scrollTo({ top: 900, behavior: 'instant' }));
  await page.locator('header a').first().focus();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => scrollY)).toBe(900);

  const contents = page.locator('main nav a');
  await contents.nth(2).focus();
  await page.context().setOffline(true);
  await expect(page.getByText('Sin conexión. Revisa tu red.')).toBeVisible();
  await contents.nth(5).focus();
  await page.keyboard.press('Shift+Tab');
  expect(problem(await page.evaluate(look))).toBeNull();
  await page.context().close();
});
