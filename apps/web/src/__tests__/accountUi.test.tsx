// ============================================================
// The shared pieces of the account pages, Help and Support (TG-17):
// components/ui, and the waiting, empty and error states of a list.
//
// jsdom reads the rules. The widths, the wrapping at 200% text and the
// captures in both themes were measured in Chromium: docs/qa/tg17/account.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => <a href={href} data-next-link="" {...rest}>{children}</a>,
}));

import { Button, ButtonLink } from '../components/ui/Button';
import { List, Row } from '../components/ui/Group';
import { WebErrorState } from '../components/WebErrorState';
import { SLOW_LOADING_MS, WebSkeletonList, WebSkeletonPage, WebSkeletonRows } from '../components/WebSkeleton';

const GLOBALS = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
const MODULE = readFileSync(join(__dirname, '../components/ui/ui.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The hex tokens of a block of globals.css. */
function tokens(selector: string): Record<string, string> {
  const start = GLOBALS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = GLOBALS.slice(start, GLOBALS.indexOf('\n}', start));
  return Object.fromEntries([...body.matchAll(/(--[a-z-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)].map((m) => [m[1]!, m[2]!]));
}

function luminance(hex: string): number {
  const h = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The declarations of the first rule with exactly this selector. */
function rule(selector: string): Record<string, string> {
  const at = MODULE.split('}').map((block) => block.trim()).find((block) => block.split('{')[0]!.trim() === selector);
  if (!at) throw new Error(`no rule ${selector}`);
  return Object.fromEntries(at.split('{')[1]!.split(';').filter((d) => d.includes(':')).map((d) => {
    const [name, ...value] = d.split(':');
    return [name!.trim(), value.join(':').trim()];
  }));
}

afterEach(async () => {
  vi.useRealTimers();
  await i18n.changeLanguage('es');
});

describe('the outline of a field, an outline button and a switch that is off', () => {
  const line = tokens(':root')['--control-line']!;

  it.each([
    ['light', ':root'],
    ['dark', '[data-theme="dark"]'],
    ['system dark', ':root:not([data-theme="light"]):not([data-theme="dark"])'],
  ])('%s: 3:1 or more on every background', (_name, selector) => {
    const theme = tokens(selector);
    for (const background of ['--bg-page', '--bg-card', '--bg-hover']) {
      expect(theme[background], background).toBeDefined();
      expect(contrast(line, theme[background]!), `${line} on ${background} ${theme[background]}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('is what the field and the outline button use', () => {
    expect(rule('.search .searchInput').border).toBe('1px solid var(--control-line)');
    expect(rule('.secondary')['border-color']).toBe('var(--control-line)');
  });
});

describe('sizes', () => {
  it.each([
    ['.back', 'min-height'], ['.small', 'min-height'], ['.searchClear', 'width'], ['.searchClear', 'height'],
    ['.button', 'min-height'], ['.search .searchInput', 'min-height'], ['.row', 'min-height'], ['.topicHead', 'min-height'],
  ])('%s is 44px or more to the touch (%s)', (selector, property) => {
    expect(parseInt(rule(selector)[property]!, 10)).toBeGreaterThanOrEqual(44);
  });

  it('a field of 16px does not make the iPhone zoom the page', () => {
    expect(rule('.search .searchInput')['font-size']).toBe('1rem');
  });

  it('one width of content for every page: 560px and 20px at each side', () => {
    expect(rule('.page')).toMatchObject({ 'max-width': '600px', padding: '8px 20px max(56px, env(safe-area-inset-bottom))' });
  });
});

describe('Button', () => {
  it('while its action is on its way: keeps the focus and its place, and takes no second press', async () => {
    const onClick = vi.fn();
    const { container } = await renderScreen(() => <Button look="primary" busy onClick={onClick}>Guardar</Button>);
    const button = getButton('Guardar');
    button.focus();
    await press(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('button')!.disabled).toBe(false);
  });

  it('never submits a form by accident', async () => {
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    await renderScreen(() => <form onSubmit={onSubmit}><Button>Cancelar</Button><Button type="submit" busy>Guardar</Button></form>);
    await press(getButton('Cancelar'));
    await press(getButton('Guardar'));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

it('a link stays inside the site with next/link and is a plain one for an anchor, a mail or a phone', async () => {
  const { container } = await renderScreen(() => (
    <>
      <ButtonLink href="/rides">Viajes</ButtonLink>
      <ButtonLink href="#contacto">Escribir</ButtonLink>
      <List>
        <Row title="Soporte" href="/support" />
        <Row title="WhatsApp" href="https://wa.me/5355550177" newTab />
        <Row title="Correo" href="mailto:soporte@tricigo.com" />
        <Row title="Versión" detail="1.0" />
      </List>
    </>
  ));
  const links = [...container.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.hasAttribute('data-next-link'), a.getAttribute('target'), a.getAttribute('rel')]);
  expect(links).toEqual([
    ['/rides', true, null, null],
    ['#contacto', false, null, null],
    ['/support', true, null, null],
    ['https://wa.me/5355550177', false, '_blank', 'noopener noreferrer'],
    ['mailto:soporte@tricigo.com', false, null, null],
  ]);
  // Safari does not announce a list without bullets unless it says it is one.
  expect(container.querySelector('ul')!.getAttribute('role')).toBe('list');
  expect(container.querySelectorAll('ul > li')).toHaveLength(4);
});

describe('a list that could not be read', () => {
  it('says so out loud, never that it is empty, and reads it again', async () => {
    const onRetry = vi.fn();
    const { container } = await renderScreen(() => <WebErrorState onRetry={onRetry} />);
    expect(container.querySelector('[role="alert"] h2')?.textContent).toBe(tr('ui.error_state.title'));
    await press(getButton(tr('retry')));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('keeps its button in place while it reads', async () => {
    const onRetry = vi.fn();
    await renderScreen(() => <WebErrorState onRetry={onRetry} retrying />);
    await press(getButton(tr('loading')));
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe('the groups of a page', () => {
  it('gives the tickets of /support the title of the other groups', () => {
    const { margin: _margin, 'font-weight': weight, ...title } = rule('.groupTitle');
    const tickets = Object.fromEntries(
      Object.entries(rule(".page [id='support-tickets-title']")).map(([name, value]) => [name, value.replace(' !important', '')]),
    );
    // Its margin and its weight, 700 too, are inline in SupportTickets.
    expect(weight).toBe('700');
    expect(tickets).toEqual(title);
  });

  it('draws the features of a row at one height, in as many columns as fit', () => {
    expect(rule('.features')['grid-template-columns']).toBe('repeat(auto-fit, minmax(min(100%, 13.75rem), 1fr))');
    expect(MODULE).toMatch(/@media \(min-width: 500px\) \{\s*\.features \{\s*grid-auto-rows: 1fr;/);
  });
});

describe('waiting', () => {
  it.each([
    ['a list of cards', () => <WebSkeletonList />],
    ['rows', () => <WebSkeletonRows />],
    ['a whole page', () => <WebSkeletonPage />],
  ])('%s has one readable status', async (_name, Screen) => {
    const { container } = await renderScreen(Screen);
    expect([...container.querySelectorAll('[role="status"]')].map((el) => el.textContent)).toEqual([tr('loading')]);
    expect(screenText()).toBe(tr('loading'));
  });

  it.each(['es', 'en', 'pt'] as const)('says the connection is slow instead of looking stuck, in %s', async (language) => {
    vi.useFakeTimers();
    await i18n.changeLanguage(language);
    await renderScreen(() => <WebSkeletonList />);
    await advance(SLOW_LOADING_MS - 1);
    expect(screenText()).toBe(i18n.t('common:loading'));
    await advance(1);
    expect(screenText()).toBe(i18n.t('common:loading_slow'));
    expect(i18n.t('common:loading_slow')).not.toBe(i18n.t('common:loading'));
  });
});
