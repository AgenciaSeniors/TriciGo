// The panel with the keyboard only, from the first Tab to closing a window (TG-15, TG-423). In a real
// Chromium: jsdom does not move the focus with Tab.
import { describe, expect } from 'vitest';
import type { Page } from '@playwright/test';
import { focused, it, METRICS } from './panelPage';

const press = async (page: Page, key: string, times = 1) => {
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
};
const wentTo = (page: Page) => page.evaluate(() => document.documentElement.dataset.wentTo);
const insideWindow = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));

/** Waits until the control with that name has the focus, and says who had it if it never does. */
async function expectFocus(page: Page, name: string) {
  let now = '';
  for (let i = 0; i < 40; i++) {
    now = await focused(page);
    if (now === name) return;
    await page.waitForTimeout(25);
  }
  expect(now).toBe(name);
}

/** Tab until the control with that name has the focus. */
async function tabTo(page: Page, name: string, limit = 80) {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if ((await focused(page)).startsWith(name)) return;
  }
  throw new Error(`Tab never reached «${name}»; it ended on «${await focused(page)}»`);
}

/** The focused control has an outline a person can see. */
const outline = (page: Page) => page.evaluate(() => {
  const style = getComputedStyle(document.activeElement!);
  return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
});

describe.concurrent('the page', () => {
  it('starts with a way past the menu, and what Tab reaches shows it', async ({ open }) => {
    const page = await open({ width: 1366, height: 900 });
    await press(page, 'Tab');
    expect(await focused(page)).toBe('Saltar al contenido');
    expect(await page.getByText('Saltar al contenido').boundingBox()).toMatchObject({ x: expect.any(Number) });
    await press(page, 'Enter');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main-content');
    await press(page, 'Tab');
    expect(await focused(page)).toBe('Conductores');
    expect(await outline(page)).toBe(true);
  });

  it('a list is sorted, opened and acted on without a mouse', async ({ open }) => {
    const page = await open({ width: 1366, height: 900 });
    await tabTo(page, 'Tarifa estimada');
    await press(page, 'Enter');
    expect(await page.locator('th[aria-sort]').innerText()).toMatch(/tarifa estimada/i);
    await tabTo(page, 'María de los Ángeles');
    await press(page, 'Tab');
    expect(await focused(page)).toBe('Asistir');
    await press(page, 'Enter');
    expect(await page.getByTestId('row-action').innerText()).toBe('asistir r1');
    // The row's own control did its thing and did not open the row.
    expect(await wentTo(page)).toBeUndefined();
    await press(page, 'Shift+Tab');
    await press(page, 'Enter');
    expect(await wentTo(page)).toBe('/drivers/r1');
  });

  it('a click in a row opens it; selecting its text or using its buttons does not', async ({ open }) => {
    const page = await open({ width: 1366, height: 900 });
    const phone = page.locator('td', { hasText: '+53 5555 0100' });
    await phone.dblclick();
    await page.evaluate(() => { delete document.documentElement.dataset.wentTo; });
    await phone.click({ clickCount: 3 });
    expect(await page.evaluate(() => String(getSelection()))).toContain('5555');
    await page.evaluate(() => { getSelection()!.removeAllRanges(); delete document.documentElement.dataset.wentTo; });
    await phone.click();
    expect(await wentTo(page)).toBe('/drivers/r1');
  });

  it('a card of the phone list opens from any point of it, and its buttons stay theirs', async ({ open }) => {
    const page = await open({ width: 360 });
    const card = page.locator('main li').filter({ hasText: '+53 5555 0100' });
    await card.scrollIntoViewIfNeeded();
    await card.getByRole('button', { name: 'Suspender' }).click();
    expect(await page.getByTestId('row-action').innerText()).toBe('suspender r1');
    expect(await wentTo(page)).toBeUndefined();
    // Where a finger falls: the card's link is drawn over the whole card.
    const fare = (await card.getByText('1,234,567 CUP').boundingBox())!;
    await page.mouse.click(fare.x + 5, fare.y + 5);
    expect(await wentTo(page)).toBe('/drivers/r1');
  });
});

describe.concurrent('the menu and what hangs from the header', () => {
  // With «reduce motion», every element had a 0.01 ms transition and what had just been shown could
  // not take the focus.
  it.for(['reduce', 'no-preference'] as const)('the phone menu keeps Tab inside, closes with Escape and gives the focus back (%s)', async (motion, { open }) => {
    const page = await open({ width: 360, motion });
    await tabTo(page, 'Abrir menú');
    await press(page, 'Enter');
    await page.getByRole('dialog', { name: 'Menú lateral' }).waitFor();
    // It starts on the page the person is on.
    await expectFocus(page, 'Conductores');
    for (let i = 0; i < 70; i++) {
      await press(page, 'Tab');
      expect(await insideWindow(page)).toBe(true);
    }
    await press(page, 'Escape');
    expect(await page.getByRole('dialog').count()).toBe(0);
    expect(await focused(page)).toBe('Abrir menú');
    await page.waitForTimeout(350);
    // Closed, none of its links is a stop of the page.
    await press(page, 'Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('aside')))).toBe(false);
  });

  it.for(['Novedades', 'Cuenta: ', 'Detalles del turno'])('%s opens, closes with Escape and closes when Tab leaves it', async (name, { open }) => {
    const page = await open({ width: 1366, height: 900 });
    await tabTo(page, name);
    await press(page, 'Enter');
    const expanded = () => page.evaluate(() => document.querySelectorAll('header [aria-expanded="true"]').length);
    expect(await expanded()).toBe(1);
    await press(page, 'Escape');
    expect(await expanded()).toBe(0);
    expect((await focused(page)).startsWith(name)).toBe(true);
    await press(page, 'Enter');
    expect(await expanded()).toBe(1);
    for (let i = 0; i < 30 && !(await page.evaluate(() => Boolean(document.activeElement?.closest('main')))); i++) await press(page, 'Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('main')))).toBe(true);
    expect(await expanded()).toBe(0);
  });

  it('news that could not be read are said so, and Reintentar reads them', async ({ open }) => {
    let fails = true;
    const page = await open({
      width: 360,
      answers: { get_admin_dashboard_metrics: () => (fails ? { status: 500, body: { message: 'x' } } : { body: METRICS }) },
    });
    await page.getByRole('button', { name: 'Novedades' }).click();
    const news = page.locator('header').getByRole('alert').or(page.locator('header [role="status"]')).filter({ hasText: 'No pudimos leer' });
    await news.waitFor();
    fails = false;
    await page.locator('header').getByRole('button', { name: 'Reintentar' }).click();
    await page.getByText('Conductores por aprobar').or(page.getByText(/conductor/i).filter({ hasText: '5' })).first().waitFor();
    expect(await news.count()).toBe(0);
  });
});

describe.concurrent('a window', () => {
  const WINDOWS: [string, string][] = [
    ['Suspender conductor', 'Motivo de la suspensión'],
    ['Ajustar saldo', 'Monto (TriciCoin)'],
    ['Enviar regalo', 'Código del usuario'],
  ];
  it.for(WINDOWS)('%s: the focus goes in, stays in and comes back', async ([opener, field], { open }) => {
    const page = await open({ show: 'windows', width: 1366, height: 900 });
    await tabTo(page, opener);
    await press(page, 'Enter');
    await page.getByRole('dialog').waitFor();
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
    const stops = new Set<string>();
    for (const key of ['Tab', 'Shift+Tab']) {
      for (let i = 0; i < 14; i++) {
        await press(page, key);
        expect(await insideWindow(page), `${key} ${i}`).toBe(true);
        stops.add(await focused(page));
      }
    }
    expect([...stops].some((stop) => stop.startsWith(field)), [...stops].join(', ')).toBe(true);
    expect(stops.has('Cancelar')).toBe(true);
    await press(page, 'Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    expect(await focused(page)).toBe(opener);
  });

  it('a reason is typed letter by letter without losing the field, and then it can be confirmed', async ({ open }) => {
    const page = await open({ show: 'windows', width: 360 });
    await tabTo(page, 'Suspender conductor');
    await press(page, 'Enter');
    const confirm = page.getByRole('dialog').getByRole('button', { name: 'Suspender conductor' });
    expect(await confirm.isDisabled()).toBe(true);
    await page.getByPlaceholder('Motivo de la suspensión').focus();
    await page.keyboard.type('No respondió a tres viajes', { delay: 5 });
    expect(await page.getByPlaceholder('Motivo de la suspensión').inputValue()).toBe('No respondió a tres viajes');
    expect(await confirm.isEnabled()).toBe(true);
  });

  it('with something typed, the first Escape does not lose it', async ({ open }) => {
    const page = await open({ show: 'windows', width: 1366, height: 900 });
    await page.getByRole('button', { name: 'Ajustar saldo' }).click();
    await page.getByRole('spinbutton').fill('1500');
    await press(page, 'Escape');
    expect(await page.getByRole('dialog').getByRole('alert').innerText()).toContain('no se ha guardado');
    expect(await page.getByRole('spinbutton').inputValue()).toBe('1500');
    await press(page, 'Escape');
    expect(await page.getByRole('dialog').count()).toBe(0);
  });

  it('neither Tab to «Cancelar» nor holding Escape down counts as the second time', async ({ open }) => {
    const page = await open({ show: 'windows', width: 1366, height: 900 });
    await page.getByRole('button', { name: 'Suspender conductor' }).click();
    const typed = page.getByRole('dialog').getByRole('textbox', { name: 'Motivo de la suspensión' });
    await typed.fill('cobro repetido');
    await tabTo(page, 'Cancelar');
    await page.keyboard.down('Escape');
    // What the system sends while the key stays down.
    for (let i = 0; i < 5; i++) await page.keyboard.down('Escape');
    await page.waitForTimeout(100);
    expect(await typed.inputValue()).toBe('cobro repetido');
    await page.keyboard.up('Escape');
    await press(page, 'Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  });

  it('Enter right after it opens does not confirm', async ({ open }) => {
    const page = await open({ show: 'windows', width: 360 });
    await tabTo(page, 'Suspender conductor');
    await press(page, 'Enter', 2);
    expect(await page.getByRole('alert').count()).toBe(0);
  });

  it('a send that fails says so over the window, and its notice can be closed from there', async ({ open }) => {
    const page = await open({ show: 'windows', width: 360 });
    await page.getByRole('button', { name: 'Suspender conductor' }).click();
    await page.getByPlaceholder('Motivo de la suspensión').fill('No respondió');
    await page.getByRole('dialog').getByRole('button', { name: 'Suspender conductor' }).click();
    const notice = page.getByRole('alert');
    await notice.waitFor();
    // In front, not behind the backdrop.
    expect(await notice.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.left + 20, box.top + box.height / 2));
    })).toBe(true);
    await notice.getByRole('button', { name: 'Cerrar aviso' }).click();
    expect(await notice.count()).toBe(0);
    expect(await page.getByRole('dialog').count()).toBe(1);
    await press(page, 'Tab');
    expect(await insideWindow(page)).toBe(true);
  });

  // A real pointer and a real focus: jsdom only knows the events a test sends.
  it('a notice stays while its × has the focus or the pointer is on it, whichever goes first', async ({ open }) => {
    const page = await open({ show: 'windows', width: 1366, height: 900 });
    await page.getByRole('button', { name: 'Mostrar avisos' }).click();
    const saved = page.locator('[data-above-dialogs] [role="status"] p', { hasText: 'Guardado' });
    const closeSaved = page.locator('[data-above-dialogs] [role="status"]').getByRole('button', { name: 'Cerrar aviso' });
    await saved.hover();
    await closeSaved.focus();
    await page.mouse.move(5, 600);
    // «Guardado» lasts 5 s; another notice closed with the mouse does not let it go either.
    await page.locator('[data-above-dialogs] > [role="alert"]').first().getByRole('button', { name: 'Cerrar aviso' }).hover();
    await page.evaluate(() => { document.querySelector<HTMLButtonElement>('[data-above-dialogs] > [role="alert"] button')!.click(); });
    await page.mouse.move(5, 600);
    await page.waitForTimeout(7_000);
    expect(await focused(page)).toBe('Cerrar aviso');
    expect(await saved.count()).toBe(1);
    await page.getByRole('button', { name: 'Mostrar avisos' }).focus();
    await saved.waitFor({ state: 'detached', timeout: 6_000 });
  });

  it.for(['reduce', 'no-preference'] as const)('opened from a menu, it gives the focus back to the menu\'s button (%s)', async (motion, { open }) => {
    const page = await open({ show: 'windows', width: 1366, height: 900, motion });
    await tabTo(page, 'Más acciones');
    await press(page, 'Enter');
    await expectFocus(page, 'Rechazar la solicitud del conductor');
    await press(page, 'ArrowDown');
    expect(await focused(page)).toBe('Eliminar la cuenta');
    await press(page, 'Enter');
    await page.getByRole('dialog').waitFor();
    expect(await insideWindow(page)).toBe(true);
    await press(page, 'Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    expect(await focused(page)).toBe('Más acciones');
  });
});

describe.concurrent('the photo of a place', () => {
  const photo = (page: Page) => page.getByRole('dialog').locator('img').evaluate((el) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top) }));

  it('is framed with the arrows, and never leaves an empty edge', async ({ open }) => {
    const page = await open({ show: 'crop', width: 1366, height: 900 });
    await page.getByRole('dialog').locator('img').evaluate((el) => (el as HTMLImageElement).decode());
    await expectFocus(page, 'Encuadre de la foto: muévela con las flechas');
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('[role="dialog"] img')?.style.top);
    const start = await photo(page);
    await press(page, 'ArrowDown');
    const lower = await photo(page);
    expect(lower.top).toBeGreaterThan(start.top + 10);
    await press(page, 'Shift+ArrowUp');
    expect((await photo(page)).top).toBeCloseTo(lower.top - 1, 1);
    // The photo is as wide as the window: there is nothing to show at its sides.
    await press(page, 'ArrowRight', 3);
    expect((await photo(page)).left).toBeCloseTo(start.left, 1);
    await press(page, 'ArrowDown', 60);
    expect((await photo(page)).top).toBeCloseTo(0, 1);
    // Tab goes on to the zoom, and closer there is room at the sides.
    await press(page, 'Tab');
    await expectFocus(page, 'Acercar');
    await press(page, 'End');
    await press(page, 'Shift+Tab');
    await press(page, 'ArrowRight');
    expect((await photo(page)).left).toBeGreaterThan(-1.5 * 600);
    expect((await photo(page)).left).not.toBeCloseTo(start.left, 0);
  });
});

describe.concurrent('the pages of a history', () => {
  it('are turned without losing the button, also at the last one', async ({ open }) => {
    const page = await open({ show: 'history', width: 1366, height: 900 });
    await tabTo(page, 'Siguiente');
    await press(page, 'Enter');
    await page.waitForTimeout(150);
    expect(await focused(page)).toBe('Siguiente');
    await press(page, 'Enter');
    await page.waitForTimeout(150);
    expect(await page.getByText('Página 3').count()).toBe(1);
    expect(await focused(page)).toBe('Siguiente');
    // There is no fourth page: the button stays, says so, and does nothing.
    await press(page, 'Enter');
    await page.waitForTimeout(150);
    expect(await page.getByText('Página 3').count()).toBe(1);
  });
});
