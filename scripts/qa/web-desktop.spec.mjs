// TG-14. See docs/qa/web-desktop.md. One clean context per visit.
import { test, expect } from '@playwright/test';

const port = Number(process.env.WEB_QA_PORT || 3103);
const origin = 'http://127.0.0.1:' + port;
const width = Number(process.env.WEB_QA_WIDTH ?? 1366);
if (![360, 1366].includes(width)) throw new Error('WEB_QA_WIDTH must be 360 or 1366.');
// A nonempty title alone also passes when a page inherits the home metadata.
const titles = {
  '/': /app de transporte/i,
  // The home title mentions both vehicles. Require the service topic first.
  '/triciclo': /^Triciclo en Cuba: [^|]+ \| TriciGo$/i,
  '/moto': /^Moto en Cuba: [^|]+ \| TriciGo$/i,
  '/auto': /almendrón|taxi en auto/i,
  '/mensajeria': /mensajería/i,
  '/conductores': /conductor/i,
  '/empresas': /empresas/i,
  '/blog': /blog/i,
  '/terms': /términos/i,
  '/privacy': /privacidad/i,
  '/refunds': /reembolsos/i,
  '/delivery-policy': /prestación del servicio/i,
  '/aml': /lavado de dinero/i,
  '/cookies': /cookies/i,
  '/contact': /contacto/i,
  '/transporte': /transporte en cuba/i,
  '/recargar': /recargar/i,
  '/login': /iniciar sesión/i,
  '/support': /soporte/i,
};
const signInRoutes = ['/book', '/empresas/registro'];
const routes = [...Object.keys(titles), ...signInRoutes];

test.use({ viewport: { width, height: width === 360 ? 800 : 850 }, locale: 'es-CU', screenshot: 'only-on-failure' });

async function checkLayout(page, theme, expectedTitle) {
  expect(await page.evaluate(() => window.innerWidth), 'effective CSS viewport width').toBe(width);
  await expect(page.locator('main h1').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page).toHaveTitle(expectedTitle);
  await page.evaluate(async () => { await document.fonts.ready; });
  const columns = page.locator('.footer-grid > div');
  await expect(columns).toHaveCount(4);
  const boxes = await columns.evaluateAll(nodes => nodes.map(node => {
    const { top, bottom, left, right } = node.getBoundingClientRect();
    return { top, bottom, left, right };
  }));
  for (const box of boxes) {
    expect(box.bottom).toBeGreaterThan(box.top);
    expect(box.right).toBeGreaterThan(box.left);
  }
  if (width === 360) {
    for (const [i, box] of boxes.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(width);
      if (i) expect(box.top, 'footer sections must stack').toBeGreaterThanOrEqual(boxes[i - 1].bottom);
    }
  } else {
    const tops = boxes.map(box => Math.round(box.top));
    expect(new Set(tops).size, 'footer columns must stay on one row').toBe(1);
  }
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow, 'horizontal overflow in pixels').toBeLessThanOrEqual(0);
}

// A client fetch can hide a loading placeholder in the server response.
async function checkLegalDocument(page, response) {
  const containsDocument = await page.evaluate(source => {
    const main = new DOMParser().parseFromString(source, 'text/html').querySelector('main');
    const title = main?.querySelector('h1');
    if (!title?.textContent?.trim()) return false;
    title.remove();
    return !!main.textContent?.trim();
  }, await response.text());
  expect(containsDocument, 'missing legal text in the server HTML').toBe(true);
}

async function visit(page, path, theme) {
  const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
  expect(response?.status()).toBe(200);
  const login = signInRoutes.includes(path);
  await expect(page).toHaveURL(url => url.origin === origin && url.pathname === (login ? '/login' : path));
  if (login) expect(new URL(page.url()).searchParams.get('return')).toBe(path);
  await checkLayout(page, theme, titles[login ? '/login' : path]);
  if (!login && path !== '/login') {
    // Compare resolved URLs: the root canonical may omit the slash.
    await expect(page.locator('link[rel="canonical"]')).toHaveJSProperty('href', 'https://tricigo.com' + path);
  }
  if (path === '/terms' || path === '/privacy') await checkLegalDocument(page, response);
  if (path === '/support') {
    await expect(page.locator('main a[href^="mailto:"]').first()).toBeVisible();
    await expect(page.locator('main details summary').first()).toBeVisible();
  }
  if (path === '/blog') {
    const post = page.locator('main a[href^="/blog/"]').first();
    await expect(post).toBeVisible();
    const headline = (await post.locator('h2').textContent())?.trim();
    expect(headline).toBeTruthy();
    const href = await post.getAttribute('href');
    await post.click();
    await expect(page).toHaveURL(origin + href);
    await expect(page.locator('link[rel="canonical"]')).toHaveJSProperty('href', 'https://tricigo.com' + href);
    await expect(page.locator('main h1').first()).toHaveText(headline);
    // Article metadata uses an absolute title if the headline already names the brand.
    const articleTitle = /tricigo/i.test(headline) ? headline : headline + ' | TriciGo';
    await checkLayout(page, theme, articleTitle);
  }
}

for (const system of ['light', 'dark']) {
  for (const saved of [null, system === 'light' ? 'dark' : 'light']) {
    test.describe('system ' + system + ', saved ' + (saved ?? 'none'), () => {
      test.use({ colorScheme: system });
      for (const path of routes) {
        test(path, async ({ page }) => {
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          if (saved) {
            await page.addInitScript(theme => localStorage.setItem('tricigo-theme', theme), saved);
          }
          await visit(page, path, saved ?? system);
          expect(errors).toEqual([]);
        });
      }
    });
  }
}
