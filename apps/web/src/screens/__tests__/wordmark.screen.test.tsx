import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { DriverDocumentsContent } from '@/app/app/driver/profile/documents/DriverDocumentsContent';
import { WebFooter } from '@/app/web-footer';

vi.mock('@tricigo/api', () => ({ useFeatureFlag: () => false }));
vi.mock('next/image', () => ({ default: (props: ComponentProps<'img'>) => <img {...props} /> }));

const root = document.documentElement;
const css = document.createElement('style');
css.textContent = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');

beforeEach(() => {
  document.head.append(css);
});

afterEach(() => {
  css.remove();
  root.removeAttribute('data-theme');
});

it.each([
  ['driver document landing', DriverDocumentsContent, 'main'],
  ['public footer', WebFooter, 'footer'],
] as const)('serves one visible TriciGo image per theme in the %s', async (_, Page, selector) => {
  await renderScreen(Page);
  const marks = document.querySelectorAll<HTMLImageElement>(selector + ' img[alt="TriciGo"]');
  const visible = () => Array.from(marks)
    .filter(mark => getComputedStyle(mark).display !== 'none')
    .map(mark => [mark.getAttribute('src'), mark.width, mark.height]);

  root.setAttribute('data-theme', 'light');
  expect(visible()).toEqual([['/logo-wordmark.png', 117, 28]]);
  root.setAttribute('data-theme', 'dark');
  expect(visible()).toEqual([['/logo-wordmark-white.png', 117, 28]]);
});
