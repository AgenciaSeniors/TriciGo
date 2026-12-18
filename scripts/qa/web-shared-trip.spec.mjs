// TG-14 item 5. See docs/qa/web-desktop.md for the loopback-only build.
import { expect, test } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.env.WEB_QA_PORT || 3118);
const sample = 'ab'.repeat(12);
const link = '/track/share/' + sample;
const photo = '/qa-delivery.svg';
const cases = [
  { name: 'unavailable', path: link, message: 'Enlace de seguimiento no válido o expirado.' },
  { name: 'completed', path: link, status: 'completed', message: 'El viaje llegó a su destino.' },
  { name: 'old ride link', path: '/ride/share/' + sample, status: 'canceled', message: 'El viaje se canceló.' },
  { name: 'disputed', path: link, status: 'disputed' },
  { name: 'old delivery link', path: '/delivery/' + sample, status: 'completed', delivery: true, message: 'El paquete se entregó.' },
  { name: 'delivery photo after retry', path: link, status: 'completed', delivery: true, retry: true, message: 'El paquete se entregó.' },
  { name: 'canceled delivery', path: link, status: 'canceled', delivery: true, message: 'El viaje se canceló.' },
  { name: 'disputed delivery', path: link, status: 'disputed', delivery: true },
];

test.use({ locale: 'es-CU', serviceWorkers: 'block', screenshot: 'only-on-failure' });

for (const width of [360, 1366]) {
  for (const [colorScheme, saved] of [['light'], ['dark'], ['light', 'dark'], ['dark', 'light']]) {
    test.describe(width + 'px ' + colorScheme + ', saved ' + (saved ?? 'none'), () => {
      test.use({ viewport: { width, height: width === 360 ? 800 : 850 }, colorScheme });
      for (const scenario of cases) {
        test(scenario.name, async ({ page }) => {
          if (saved) await page.addInitScript(theme => localStorage.setItem('tricigo-theme', theme), saved);
          const errors = [];
          const requested = [];
          const deliveryReads = [];
          let photoRequests = 0;
          page.on('pageerror', error => errors.push(error.message));
          await page.route('**/*', async route => {
            const request = route.request();
            const { origin: host, pathname } = new URL(request.url());
            if (host !== origin) return route.abort();
            if (pathname === photo) {
              photoRequests++;
              return route.fulfill({
                contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="teal"/></svg>',
              });
            }
            if (!pathname.startsWith('/rest/v1/')) return route.continue();
            const { status, delivery } = scenario;
            if (pathname === '/rest/v1/rpc/get_shared_ride_by_token') {
              requested.push(request.postDataJSON().p_token);
              const ride = {
                id: '33333333-3333-4333-8333-333333333333', status,
                service_type: 'moto_standard', pickup_address: 'QA start', dropoff_address: 'QA end',
              };
              return route.fulfill({ json: status ? [ride] : [] });
            }
            if (pathname === '/rest/v1/rpc/get_public_delivery_by_token' && delivery) {
              deliveryReads.push(request.postDataJSON().p_token);
              if (scenario.retry && deliveryReads.length === 2) {
                return route.fulfill({ status: 503, json: { message: 'Try again' } });
              }
              // The first completed snapshot predates the photo. Other outcomes
              // get a photo URL deliberately to catch accidental display.
              const hasPhoto = status !== 'completed' || (scenario.retry && deliveryReads.length > 2);
              return route.fulfill({ json: [{
                package_description: 'QA parcel', delivery_photo_url: hasPhoto ? photo : null,
              }] });
            }
            return route.fulfill({ json: [] });
          });

          const response = await page.goto(origin + scenario.path);
          expect(response?.status()).toBe(200);
          await expect(page).toHaveURL(origin + link);
          const panel = page.locator('.track-page');
          const home = panel.getByRole('link', { name: /Ir a TriciGo/ });
          await expect(home).toHaveAttribute('href', '/');
          await home.click({ trial: true, timeout: 4000 });
          expect(requested).toContain(sample);
          if (scenario.status) await expect(panel.getByRole('heading')).toHaveText('Este viaje terminó');
          if (scenario.message) await expect(panel.getByText(scenario.message, { exact: true })).toBeVisible();
          else await expect(panel.locator('p')).toHaveCount(0);
          if (scenario.retry) {
            const image = panel.getByRole('img', { name: 'Foto de la entrega', exact: true });
            await expect(image).toBeVisible({ timeout: 10000 });
            await expect(image).toHaveAttribute('src', photo);
            await expect(image).toHaveJSProperty('naturalWidth', 640);
            expect(deliveryReads.length).toBeGreaterThanOrEqual(3);
            expect(photoRequests).toBeGreaterThan(0);
          } else {
            await expect(panel.locator('img')).toHaveCount(0);
            expect(photoRequests).toBe(0);
          }
          if (scenario.delivery) {
            expect(deliveryReads).toContain(sample);
            expect(deliveryReads.every(value => value === sample)).toBe(true);
          }
          await expect(panel).not.toContainText(/QA start|QA end|QA parcel/);
          await expect(page.locator('html')).toHaveAttribute('data-theme', saved ?? colorScheme);
          expect(await page.evaluate(() => window.innerWidth)).toBe(width);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow).toBe(0);
          expect(errors).toEqual([]);
        });
      }
    });
  }
}
