// The shared pieces of the panel with text at 200 % on the narrowest phones: nothing is cut, nothing
// leaves the screen (TG-15, TG-407, TG-415, TG-441). In a real Chromium, inside the real shell.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect } from 'vitest';
import type { Page } from '@playwright/test';
import es from '@tricigo/i18n/locales/es/admin.json';
import { canOpenPanelPath, type PanelRole } from '@tricigo/utils/adminPanelAccess';
import { panelPageName } from '../components/layout/panelNav';
import { brokenWords, coveredText, cutText, it, lostControls, smallControls, waitingRides } from './panelPage';

async function expectEverythingFits(page: Page) {
  expect(await cutText(page)).toEqual([]);
  expect(await coveredText(page)).toEqual([]);
  expect(await brokenWords(page)).toEqual([]);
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
    const page = await open({ show, width, text, waiting: 1 });
    await expectEverythingFits(page);
  });

  // These two cut their columns on a phone with no way to reach them, and had no window to edit in.
  it.for([
    { show: 'service-types', edit: 'Editar Auto Confort' },
    { show: 'zones', edit: 'Editar Aeropuerto Internacional José Martí (terminales 1, 2 y 3)' },
  ])('the settings hold, and so does their window: $show', async ({ show, edit }, { open }) => {
    const page = await open({ show, width, text });
    await expectEverythingFits(page);
    await page.getByRole('button', { name: edit }).filter({ visible: true }).click();
    const box = (await page.getByRole('dialog').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    await expectEverythingFits(page);
  });

  it('the history of a record and the framing of a photo hold', async ({ open }) => {
    await expectEverythingFits(await open({ show: 'history', width, text }));
    const page = await open({ show: 'crop', width, text });
    await page.getByRole('dialog').waitFor();
    await expectEverythingFits(page);
  });

  it('no page of the menu breaks a word', async ({ open }) => {
    const page = await open({ width, text });
    if (width < 1024) {
      await page.getByRole('button', { name: 'Abrir menú', exact: true }).click();
      await page.waitForTimeout(350);
    }
    expect(await brokenWords(page)).toEqual([]);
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

/** Every name the header can show, from the pages that exist. */
const TITLES = [...new Set(readdirSync(fileURLToPath(new URL('../app', import.meta.url)), { recursive: true, encoding: 'utf-8' })
  .filter((file) => /(^|[\\/])page\.tsx$/.test(file))
  .map((file) => panelPageName(`/${file.split(/[\\/]/).slice(0, -1).join('/')}`).title.labelKey)
  .map((key) => key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], es) as string))];

describe.concurrent('the name of the page', () => {
  // The panel's fonts come from Google. Until they arrive, or without them, the system's are used,
  // and some are much wider: the extra space between letters stands for them (WCAG 1.4.12 asks for
  // the same 0.12em).
  it.for([320, 360, 768, 1024, 1366].flatMap((width) => [{ width, text: 1 }, { width, text: 2 }]))(
    'no word of any page name is broken while it fits in the header, at $width px with text x$text', async ({ width, text }, { open }) => {
      expect(TITLES.length).toBeGreaterThan(30);
      const page = await open({ width, text });
      const broken = await page.evaluate((titles) => {
        const header = document.querySelector('header')!;
        const title = header.querySelector('h1')!;
        const { paddingLeft, paddingRight } = getComputedStyle(header);
        const room = header.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
        title.style.letterSpacing = '0.12em';
        const linesOf = () => { const words = document.createRange(); words.selectNodeContents(title); return new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size; };
        const found: string[] = [];
        for (const word of new Set(titles.flatMap((name) => name.split(' ')))) {
          title.textContent = word;
          title.style.whiteSpace = 'nowrap';
          const words = document.createRange();
          words.selectNodeContents(title);
          const wide = words.getBoundingClientRect().width;
          title.style.whiteSpace = '';
          if (wide <= room && linesOf() > 1) found.push(`${word}: ${Math.round(wide)} of ${Math.round(room)} px`);
          if (header.scrollWidth > header.clientWidth + 1) found.push(`${word}: the header scrolls sideways`);
        }
        return found;
      }, TITLES);
      expect(broken).toEqual([]);
    });
});

describe.concurrent('the red banner of rides without a driver', () => {
  const SCREENS = [{ width: 360, height: 640, text: 1 }, { width: 360, height: 740, text: 2 }, { width: 1366, height: 657, text: 2 }, { width: 1366, height: 768, text: 1 }];
  it.for(SCREENS)('with six rides, the one that asked for help and the count are in view at $width x $height, text x$text', async (screen, { open }) => {
    const page = await open({ ...screen, waiting: 6 });
    await expectEverythingFits(page);
    const banner = page.locator('[role="status"]').filter({ hasText: 'pidió ayuda' });
    expect((await banner.locator('p').first().innerText()).toLowerCase()).toBe('un pasajero pidió ayuda · 6 viajes esperando conductor');
    // The page keeps more than half of the screen.
    expect((await banner.boundingBox())!.height).toBeLessThanOrEqual(screen.height * 0.43);
    const asked = banner.getByRole('link').first();
    expect(await asked.innerText()).toContain('BIENVENIDA');
    expect(await asked.getAttribute('href')).toBe('/rides/00000000-0000-4000-8000-0000000000a6/assist');
    const inView = await asked.evaluate((el) => {
      const row = el.getBoundingClientRect();
      const list = el.closest('[role="status"]')!.getBoundingClientRect();
      return Math.min(row.bottom, list.bottom) - row.top;
    });
    expect(inView).toBeGreaterThanOrEqual(44);
  });

  it.for([{ width: 320, height: 568, text: 2 }, { width: 360, height: 640, text: 1.3 }, { width: 740, height: 360, text: 2 }, { width: 320, height: 568, text: 1 }, { width: 1366, height: 657, text: 2 }])(
    'every ride can be reached at $width x $height, text x$text', async (screen, { open }) => {
      const page = await open({ ...screen, waiting: 5 });
      const banner = page.locator('[role="status"]').filter({ has: page.locator('ul') });
      for (const ride of await banner.getByRole('link').all()) {
        await ride.focus();
        await page.waitForTimeout(50);
        // Its code is in view and nothing is over it: not the title that stays, nor the page.
        const code = ride.locator('.font-mono');
        const seen = await code.evaluate((el) => {
          const line = el.getClientRects()[0]!;
          const top = document.elementFromPoint(line.left + 4, line.top + line.height / 2);
          return Boolean(top && (el.contains(top) || top.contains(el)));
        });
        expect(seen, await code.innerText()).toBe(true);
      }
      await expectEverythingFits(page);
    });

  it('the check of covered text waits for the rides, takes no edge of the list for a cover, and finds a real one', async ({ open }) => {
    // The rides of a busy machine: without the wait, a test went over none of them.
    const late = async () => { await new Promise((done) => setTimeout(done, 1000)); return { body: waitingRides(5) }; };
    const page = await open({ width: 360, height: 640, text: 1.3, waiting: 5, answers: { admin_support_waiting_rides_v2: late } });
    const list = page.locator('[role="status"]').filter({ has: page.locator('ul') });
    expect(await list.getByRole('link').count()).toBe(5);
    // A line of text cut through its middle by the edge of the list, at each of these positions.
    for (let top = 0; top <= 120; top += 1) {
      await list.evaluate((el, y) => { el.scrollTop = y; }, top);
      expect(await coveredText(page), `scrolled ${top} px`).toEqual([]);
    }
    await page.evaluate(() => {
      const over = document.createElement('div');
      Object.assign(over.style, { position: 'absolute', inset: '0', background: 'white', zIndex: '99' });
      document.body.append(over);
    });
    expect((await coveredText(page)).length).toBeGreaterThan(5);
  });

  it('a new ride brings a list left scrolled down back to its top', async ({ open }) => {
    let rides = waitingRides(5);
    const page = await open({ width: 360, height: 640, answers: { admin_support_waiting_rides_v2: () => ({ body: rides }) } });
    const list = page.locator('[role="status"]').filter({ has: page.locator('ul') });
    await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    // The panel asks again when it is told that the rides changed, as after an assignment.
    const askAgain = () => page.evaluate(() => { window.dispatchEvent(new Event('tricigo:support-rides-changed')); });
    await askAgain();
    await page.waitForTimeout(200);
    // The same rides again: the list stays where the person put it.
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    rides = [{ ...waitingRides(1)[0]!, ride_id: '00000000-0000-4000-8000-0000000000b9', code: 'NUEVO' }, ...rides];
    await askAgain();
    await page.waitForFunction(() => document.querySelector('[role="status"] ul')?.textContent?.includes('NUEVO'), );
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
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
  it.for(['list', 'past-end', 'error', 'windows', 'history', 'service-types', 'zones'])('every control is as high as a finger: %s', async (show, { open }) => {
    const page = await open({ show, width: 360, waiting: 1 });
    expect(await smallControls(page)).toEqual([]);
  });

  it.for(PANEL_ROLES)('%s sees its own pages and tools, and they fit at 320 px with text x2', async (role, { open }) => {
    const page = await open({ width: 320, text: 2, role, waiting: 1 });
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
