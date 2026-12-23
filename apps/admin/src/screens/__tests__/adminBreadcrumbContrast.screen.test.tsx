import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import preset from '@tricigo/theme/tailwind-preset';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';

vi.mock('next/link', () => ({ default: 'a' }));

const css = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');
const colors = (preset as { theme: { extend: { colors: Record<string, Record<string, string>> } } }).theme.extend.colors;

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function shade(element: Element, utility: string, dark: boolean) {
  const find = (prefix: string) => Array.from(element.classList).find((c) => c.startsWith(prefix + utility));
  const token = (dark && find('dark:')) || find('');
  if (!token) throw new Error('No color utility for ' + utility);
  return token.slice(token.lastIndexOf('-') + 1);
}

it.each([':root', '.dark'])('keeps each breadcrumb link legible against the inherited %s panel surface', async (selector) => {
  const { container } = await renderScreen(() => (
    <AdminBreadcrumb items={[{ label: 'Incidentes', href: '/incidents' }, { label: 'Detalle del incidente' }]} />
  ));
  const nav = container.querySelector('nav')!;
  const link = nav.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('/incidents');
  expect(nav.lastElementChild?.textContent).toBe('Detalle del incidente');
  const grey = shade(nav, 'text-neutral-', selector === '.dark');
  const orange = shade(link, 'hover:text-primary-', selector === '.dark');

  const block = css.split(selector + ' {')[1]!.split('}')[0]!;
  const surface = block.match(/--surface-sunken:\s*([\d ]+);/)![1]!;
  const background = luminance(surface.split(' ').map(Number));
  for (const hex of [colors.neutral![grey]!, colors.primary![orange]!]) {
    const text = luminance(hex.match(/[a-f\d]{2}/gi)!.map((pair) => parseInt(pair, 16)));
    expect.soft((Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
});
