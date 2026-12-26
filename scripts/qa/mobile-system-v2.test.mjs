// TG-7. The reference must keep the loaded typefaces and work at enlarged sizes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from '@playwright/test';

const file = new URL('../../docs/mockups/mobile-system-v2.html', import.meta.url);
const embed = (asset, mime) =>
  'data:' + mime + ';base64,' + readFileSync(new URL(asset, file)).toString('base64');
const html = readFileSync(file, 'utf8')
  .replace(/\.\.\/\.\.\/node_modules\/@expo-google-fonts\/[\w-]+\/[\w-]+\/\w+\.ttf/g, (path) =>
    embed(path, 'font/ttf'),
  )
  .replace('../../apps/web/public/logo-wordmark.png', (path) => embed(path, 'image/png'));

// Runs in Chromium. All text on the two specimens uses opaque ink and solid backgrounds.
function inspectScreens() {
  function luminance(color) {
    const [r, g, b] = color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map((component) => {
        const channel = Number(component) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  return Array.from(document.querySelectorAll('.screen'), (screen) => {
    const bounds = screen.getBoundingClientRect();
    const header = screen.querySelector('header').getBoundingClientRect();
    const failures = [];
    for (const node of screen.querySelectorAll('*')) {
      if (!node.clientWidth || node instanceof SVGElement) continue;
      const rect = node.getBoundingClientRect();
      const name = node.className || node.tagName;
      if (
        node.scrollWidth > node.clientWidth + 1 ||
        node.scrollHeight > node.clientHeight + 1 ||
        rect.left < bounds.left - 1 ||
        rect.right > bounds.right + 1
      )
        failures.push(name + ' overflow');
      if (
        ![...node.childNodes].some((child) => child.nodeType === Node.TEXT_NODE && child.textContent.trim())
      )
        continue;
      let surface = node;
      while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)')
        surface = surface.parentElement;
      const a = luminance(getComputedStyle(node).color);
      const b = luminance(getComputedStyle(surface).backgroundColor);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) failures.push(name + ' contrast ' + ratio.toFixed(2));
    }
    return {
      failures,
      width: bounds.width,
      inset: header.left - bounds.left,
      top: header.top - bounds.top,
      theme: screen.dataset.theme,
      state: screen.querySelector('.state').textContent,
      label: getComputedStyle(screen.querySelector('.sample')).fontSize,
      routeVisible: screen.querySelector('.route').getBoundingClientRect().width > 0,
    };
  });
}

test('mobile v2 specimens keep readable text, layout and truthful states', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, offline: true });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').length), 4);
  assert(await page.locator('.mast img').evaluate((img) => img.complete && img.naturalWidth > 0));
  const detail = page.locator('details').first();
  await detail.locator('summary').focus();
  await page.keyboard.press('Enter');
  assert(await detail.evaluate((el) => el.open));
  await page.keyboard.press('Space');
  assert(!(await detail.evaluate((el) => el.open)));
  await page.evaluate(() =>
    document.querySelectorAll('.screen details').forEach((el) => {
      el.open = true;
    }),
  );

  const states = { ready: 'Completado', pending: 'Actualizando', failed: 'Sin conexión' };
  for (const width of [320, 360, 390]) {
    await page.selectOption('#w', String(width));
    for (const scale of [1, 1.5, 2]) {
      await page.selectOption('#z', String(scale));
      for (const theme of ['split', 'inverse']) {
        await page.selectOption('#t', theme);
        for (const [state, label] of Object.entries(states)) {
          await page.selectOption('#s', state);
          const screens = await page.evaluate(inspectScreens);
          assert.deepEqual(
            screens.map((x) => x.theme),
            theme === 'split' ? ['light', 'dark'] : ['dark', 'light'],
          );
          for (const screen of screens) {
            assert.deepEqual(screen.failures, [], JSON.stringify({ width, scale, theme, state, screen }));
            assert.deepEqual([screen.width, screen.inset, screen.top], [width, 20, 14]);
            assert.equal(screen.label, 16 * scale + 'px');
            assert.equal(screen.state, label);
            assert.equal(screen.routeVisible, state === 'ready');
          }
        }
      }
    }
  }
});
