// The shared pieces of the panel with text at 200 % on the narrowest phones: nothing is cut, nothing
// leaves the screen (TG-15, TG-407, TG-415, TG-441). In a real Chromium, inside the real shell.
import { describe, expect } from 'vitest';
import type { Page } from '@playwright/test';
import { canOpenPanelPath, type PanelRole } from '@tricigo/utils/adminPanelAccess';
import { cutText, it, lostControls, smallControls } from './panelPage';

async function expectEverythingFits(page: Page) {
  expect(await cutText(page)).toEqual([]);
  expect(await lostControls(page)).toEqual([]);
}

const PANEL_ROLES: PanelRole[] = ['super_admin', 'admin', 'operator', 'marketing'];
const hrefs = (links: (HTMLElement | SVGElement)[]) => links.map((link) => link.getAttribute('href')!.split('?')[0]!);

const SIZES = [
  { width: 320, text: 2 },
  { width: 360, text: 2 },
  { width: 360, text: 1.3 },
  { width: 320, text: 1 },
  { width: 768, text: 2 },
  { width: 1366, text: 2 },
];

describe.concurrent.each(SIZES)('at $width px with text x$text', ({ width, text }) => {
  it.for(['list', 'loading', 'empty', 'filtered', 'past-end', 'error'])('the lists hold: %s', async (show, { open }) => {
    const page = await open({ show, width, text, waitingRide: true });
    await expectEverythingFits(page);
  });

  it('the menu, the news and the account hold', async ({ open }) => {
    const page = await open({ width, text });
    if (width < 1024) {
      await page.getByRole('button', { name: 'Abrir menú', exact: true }).click();
      await page.waitForTimeout(350);
      await expectEverythingFits(page);
      await page.getByRole('dialog').getByRole('button', { name: 'Cerrar menú' }).click();
      await page.waitForTimeout(350);
    }
    await page.getByRole('button', { name: 'Novedades' }).click();
    await page.getByRole('region', { name: 'Novedades' }).or(page.getByRole('group', { name: 'Novedades' })).first().waitFor();
    await expectEverythingFits(page);
    await page.getByRole('button', { name: /^Cuenta: / }).click();
    await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor();
    await expectEverythingFits(page);
  });

  it.for(['Suspender conductor', 'Ajustar saldo', 'Enviar regalo'])('the window holds: %s', async (name, { open }) => {
    const page = await open({ show: 'windows', width, text });
    await page.getByRole('button', { name, exact: true }).click();
    const box = (await page.getByRole('dialog').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    await expectEverythingFits(page);
  });

  it('the notices and the menu of actions hold', async ({ open }) => {
    const page = await open({ show: 'windows', width, text });
    await page.getByRole('button', { name: 'Mostrar avisos' }).click();
    expect(await page.getByRole('alert').count()).toBe(2);
    for (const notice of await page.locator('[data-above-dialogs] [role="alert"], [data-above-dialogs] [role="status"] > div').all()) {
      const box = (await notice.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    await expectEverythingFits(page);
    while (await page.getByRole('button', { name: 'Cerrar aviso' }).count()) await page.getByRole('button', { name: 'Cerrar aviso' }).first().click();
    const actions = page.getByRole('button', { name: 'Más acciones' });
    // The menu closes when the page scrolls: the scroll to its button comes first.
    await actions.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await actions.click();
    const menu = (await page.getByRole('menu').boundingBox())!;
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(width);
    await expectEverythingFits(page);
  });
});

describe.concurrent('the text really grows', () => {
  // A page whose sizes were all in px would pass every check above without growing.
  it('twice as big in the header, the lists, the windows and the notices', async ({ open }) => {
    const size = async (text: number) => {
      const page = await open({ show: 'windows', width: 360, text });
      await page.getByRole('button', { name: 'Mostrar avisos' }).click();
      const notice = await page.getByRole('alert').first().locator('p').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const title = await page.locator('header p, header h1').last().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const list = await open({ width: 360, text });
      const row = await list.locator('main li dd').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      const figure = await list.getByText('Viajes completados').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      return { notice, title, row, figure };
    };
    const normal = await size(1);
    const large = await size(2);
    for (const piece of Object.keys(normal) as (keyof typeof normal)[]) expect(large[piece], piece).toBeCloseTo(normal[piece] * 2, 0);
  });
});

describe.concurrent('on a phone', () => {
  it.for(['list', 'past-end', 'error', 'windows'])('every control is as high as a finger: %s', async (show, { open }) => {
    const page = await open({ show, width: 360, waitingRide: true });
    expect(await smallControls(page)).toEqual([]);
  });

  it.for(PANEL_ROLES)('%s sees its own pages and tools, and they fit at 320 px with text x2', async (role, { open }) => {
    const page = await open({ width: 320, text: 2, role, waitingRide: true });
    await expectEverythingFits(page);
    // Marketing does not attend rides: neither the red banner nor the support shift.
    const attends = role !== 'marketing';
    expect(await page.getByText('Un pasajero pidió ayuda').count()).toBe(attends ? 1 : 0);
    expect(await page.getByRole('button', { name: 'Detalles del turno' }).count()).toBe(attends ? 1 : 0);

    const bar = await page.getByRole('navigation', { name: 'Navegación móvil' }).getByRole('link').evaluateAll(hrefs);
    await page.getByRole('button', { name: 'Abrir menú', exact: true }).click();
    await page.waitForTimeout(350);
    await expectEverythingFits(page);
    const menu = await page.getByRole('navigation', { name: 'Navegación principal' }).getByRole('link').evaluateAll(hrefs);
    expect(bar.length).toBeGreaterThan(2);
    expect(menu.length).toBeGreaterThan(bar.length);
    expect([...bar, ...menu].filter((path) => !canOpenPanelPath(role, path))).toEqual([]);
  });
});
