// The titles grow with the text size of the browser and stay inside their place (TG-15). Sizes and
// boxes, not letters: the width of a word depends on the font this machine has.
import { describe, expect } from 'vitest';
import type { Page } from '@playwright/test';
import { brokenWords, coveredText, cutText, it, type OpenOptions } from './panelPage';

const sizes = (page: Page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-size]')]
  .map((title) => [(title as HTMLElement).dataset.size!, Number.parseFloat(getComputedStyle(title).fontSize)])));

describe.concurrent('the titles and the small text', () => {
  it.for([320, 360, 1366])('at $0 px and the normal text size, they measure what they measured in pixels', async (width, { open }) => {
    const wide = width >= 768;
    expect(await sizes(await open({ show: 'titles', width }))).toEqual({
      eyebrow: 10, 'title-sm': 14, title: 15, 'title-md': 17, 'title-lg': 18, '2xl': 24, '3xl': 30,
      page: wide ? 30 : 26, hero: wide ? 36 : 28,
      9: 9, 9.5: 9.5, 10: 10, 10.5: 10.5, 11: 11, 11.5: 11.5, 12: 12, 12.5: 12.5, 13: 13, 13.5: 13.5, 14: 14, 15: 15,
    });
  });

  it('with the text at 200 % they are twice as large on a computer', async ({ open }) => {
    const [normal, large] = await Promise.all([1, 2].map(async (text) => sizes(await open({ show: 'titles', width: 1366, text }))));
    expect(large).toEqual(Object.fromEntries(Object.entries(normal!).map(([name, px]) => [name, px * 2])));
  });

  it.for([[320, 1.3], [360, 1.3], [320, 2], [360, 2]] as const)('at $0 px with text x$1 they grow, and a page title stops at 11 % of the width', async ([width, text], { open }) => {
    const [normal, large] = await Promise.all([1, text].map(async (k) => sizes(await open({ show: 'titles', width, text: k }))));
    for (const [name, px] of Object.entries(large!)) {
      expect(px, name).toBeGreaterThan(normal![name]!);
      if (['page', 'hero', '2xl', '3xl'].includes(name)) expect(px, name).toBeLessThanOrEqual(width * 0.11 + 0.01);
    }
  });

  it.for([[320, 2], [360, 2], [360, 1.3], [768, 2], [1024, 2], [1366, 2]] as const)('the cards of Ajustes and the greeting hold at $0 px with text x$1', async ([width, text], { open }) => {
    const page = await open({ show: 'titles', width, text });
    expect(await cutText(page)).toEqual([]);
    // The arrow and the clock, next to a title that grew.
    const spilled = () => page.evaluate(() => [...document.querySelectorAll('main h1, main h3')].flatMap((title) => {
      const words = document.createRange();
      words.selectNodeContents(title);
      return words.getBoundingClientRect().right > title.getBoundingClientRect().right + 1.5 ? [title.textContent] : [];
    }));
    expect(await spilled()).toEqual([]);
    for (const title of await page.locator('main h3').all()) await title.scrollIntoViewIfNeeded();
    expect(await coveredText(page)).toEqual([]);
  });

  it('the clock stays next to the greeting while it fits, and goes below when it does not', async ({ open }) => {
    // The two greetings of the fixture: «Maria» and one whole word wider than the card at 200 %.
    const places = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.admin-aurora')].map((card) => {
      const [greeting, clock] = [...card.querySelector('h1')!.parentElement!.parentElement!.children].map((el) => el.getBoundingClientRect());
      return clock!.top >= greeting!.bottom ? 'below' : 'next to it';
    }));
    expect(await places(await open({ show: 'titles', width: 1366 }))).toEqual(['next to it', 'next to it']);
    expect(await places(await open({ show: 'titles', width: 1366, text: 2 }))).toEqual(['next to it', 'below']);
    // The words of the clock grow too: on a tablet it does not fit next to any name.
    expect(await places(await open({ show: 'titles', width: 768, text: 2 }))).toEqual(['below', 'below']);
  });

  /** The page of Soporte at 200 % with one ticket open, and the title of the ticket. */
  async function openTicket(open: (options: OpenOptions) => Promise<Page>, width: number, subject: string, more: { description?: string; messages?: unknown[] } = {}) {
    const ticket = {
      id: 't1', user_id: 'u1', subject, description: more.description ?? null, category: 'payment', status: 'open', priority: 'normal', ride_id: null,
      created_at: '2026-12-23T12:00:00Z', updated_at: '2026-12-23T12:00:00Z', requester: { id: 'u1', full_name: 'Ana María Pérez', phone: null },
    };
    const page = await open({ show: 'support', width, text: 2, answers: { support_tickets: [ticket], ticket_messages: more.messages ?? [] } });
    await page.getByRole('button', { name: subject }).click();
    const title = page.locator('main h2', { hasText: subject });
    await title.waitFor();
    return { page, title };
  }

  it('at 360 px the name of the passenger is not one letter per line, and the reply can be sent', async ({ open }) => {
    const { page } = await openTicket(open, 360, 'No me llegó el recibo');
    expect((await brokenWords(page)).filter((word) => /María|Pérez|llegó|recibo/.test(word))).toEqual([]);
    const send = (await page.getByRole('button', { name: 'Enviar', exact: true }).boundingBox())!;
    expect(send.x + send.width).toBeLessThanOrEqual(360);
  });

  it('at 360 px a long ticket does not leave its card and the whole conversation is in sight', async ({ open }) => {
    const { page } = await openTicket(open, 360, 'No me llegó el recibo', {
      description: 'Pagué el viaje de ayer con TriciCoin y todavía no me llegó el recibo al correo. '.repeat(3),
      messages: ['Hola, lo revisamos.', 'Gracias. Es el del viaje al aeropuerto.', 'Ya te lo enviamos de nuevo.'].map((message, i) => (
        { id: `m${i}`, ticket_id: 't1', sender_id: 'u1', is_admin: i !== 1, message, created_at: '2026-12-23T12:00:00Z' })),
    });
    await page.getByText('Ya te lo enviamos de nuevo.').waitFor();
    const cut = await page.locator('[data-testid="ticket-messages"]').evaluate((el) => {
      const card = el.closest('.admin-card')!;
      return { conversation: el.scrollHeight - el.clientHeight, card: card.scrollHeight - card.clientHeight };
    });
    expect(cut.conversation).toBeLessThanOrEqual(1);
    expect(cut.card).toBeLessThanOrEqual(1);
  });

  it.for([360, 768, 1366])('the subject of a ticket is written by a person: a word without end stays in its box, at $0 px', async (width, { open }) => {
    const { title } = await openTicket(open, width, `Cobro ${'duplicado'.repeat(12)}`);
    const [words, box] = await title.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [range.getBoundingClientRect().right, el.parentElement!.getBoundingClientRect().right];
    });
    expect(words).toBeLessThanOrEqual(box! + 1.5);
  });

  /** Moto Deportiva with eight digits billed: its cards of figures. */
  const openFigures = async (open: (options: OpenOptions) => Promise<Page>, width: number, text: number) => {
    const page = await open({ show: 'moto', width, text, answers: { admin_moto_deportiva_overview: { active: true, visible: true, status: 'available', pilots: [] }, admin_moto_deportiva_metrics: {
      days: 30, subscribers_now: 1240, subscribers_new: 85, notices_sent: 12, people_notified: 900, requests: 420, completed: 300,
      canceled: 90, switched_to_moto: 30, revenue_cup: 12345678, first_ride_people: 210, pilot_hours_online: 123.5,
    } } });
    await page.getByText('Facturado', { exact: true }).waitFor();
    return page.evaluate(() => [...document.querySelectorAll('main p.text-page')].map((figure) => {
      const words = document.createRange();
      words.selectNodeContents(figure);
      const [text, card, style] = [words.getBoundingClientRect(), figure.parentElement!.getBoundingClientRect(), getComputedStyle(figure.parentElement!)];
      return { value: figure.textContent!, left: Math.round(card.left), room: card.right - Number.parseFloat(style.paddingRight) - text.right };
    }));
  };

  it.for([[320, 2], [360, 1.3], [640, 2], [768, 2], [1024, 1], [1024, 1.3], [1024, 1.5], [1024, 2], [1366, 2]] as const)('what Moto Deportiva billed stays inside its card at $0 px with text x$1', async ([width, text], { open }) => {
    const figures = await openFigures(open, width, text);
    expect(figures).toHaveLength(9);
    expect(figures.some(({ value }) => value.includes('12,345,678'))).toBe(true);
    expect(figures.filter(({ room }) => room < -0.5)).toEqual([]);
  });

  it.for([[360, 1], [640, 2], [768, 2], [1023, 2], [1024, 3], [1366, 3], [1920, 3]] as const)('at the normal text size its cards keep their columns: at $0 px, $1', async ([width, columns], { open }) => {
    expect(new Set((await openFigures(open, width, 1)).map(({ left }) => left)).size).toBe(columns);
  });

  it.for([[768, 2], [1024, 3], [1366, 3]] as const)('at the normal text size Ajustes keeps its columns: at $0 px, $1', async ([width, columns], { open }) => {
    const page = await open({ show: 'titles', width });
    const lefts = await page.evaluate(() => [...document.querySelectorAll('main a.admin-card')].map((card) => Math.round(card.getBoundingClientRect().left)));
    expect(new Set(lefts).size).toBe(columns);
  });
});
