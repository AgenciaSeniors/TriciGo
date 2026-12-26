// TG-155: the record pages and /pois wear the redesign: the panel's page
// title (eyebrow + display title) and admin-card sections, not the old
// text-3xl heading and shadow-sm cards.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { PageTitle } from '@/components/panel/PageTitle';

const APP = join(__dirname, '..', '..', 'app');
const PAGES = ['rides/[id]/page.tsx', 'users/[id]/page.tsx', 'businesses/[id]/page.tsx', 'pois/page.tsx'];

describe('record pages', () => {
  it.each(PAGES)('%s uses the panel page title and cards', (page) => {
    const src = readFileSync(join(APP, page), 'utf8');
    expect(src).toContain('<PageTitle');
    expect(src).not.toMatch(/<h1 className="text-(2xl|3xl) font-bold/);
    expect(src).not.toMatch(/className="bg-surface-elevated (rounded-xl shadow-sm border border-line|border-line rounded-xl)/);
    expect(src).not.toMatch(/(bg|text|border)-(neutral|gray)-\d/);
  });
});

describe('PageTitle', () => {
  it('draws the eyebrow over a display h1', async () => {
    await renderScreen(() => <PageTitle eyebrow="Operación · viajes">Viaje #1234abcd</PageTitle>);
    expect(document.body.textContent).toContain('Operación · viajes');
    const h1 = document.querySelector('h1')!;
    expect(h1.textContent).toBe('Viaje #1234abcd');
    expect(h1.className).toContain('font-display');
  });
});

// The settings sub-pages got the panel header in b6bc722; their bodies keep
// the old shadow-sm cards and neutral-* greys until this guard.
const SETTINGS = readdirSync(join(APP, 'settings'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => `settings/${d.name}/page.tsx`);

describe('settings pages', () => {
  it.each(SETTINGS)('%s uses admin-card and the panel tokens', (page) => {
    const src = readFileSync(join(APP, page), 'utf8');
    expect(src).not.toMatch(/bg-surface-elevated rounded-xl (p-\d+ )?shadow-sm border/);
    expect(src).not.toMatch(/(bg|text|border)-(neutral|gray)-\d/);
  });
});

// /reports: the sections it draws share the redesign's display heading.
describe('reports sections', () => {
  it.each(['app/reports/page.tsx', 'components/panel/ProductFailuresSection.tsx', 'components/panel/PushReach.tsx'])(
    '%s uses the display heading', (file) => {
      const src = readFileSync(join(APP, '..', file), 'utf8');
      expect(src).not.toMatch(/<h[12] className="text-(lg|xl|2xl) font-bold/);
    });
});

// Shared primitives every page draws (breadcrumb, confirm dialog, empty
// state, table skeleton) take the panel tokens, not raw neutral-* greys.
describe('shared panel primitives', () => {
  it.each(['AdminBreadcrumb', 'AdminConfirmModal', 'AdminEmptyState', 'AdminTableSkeleton'])('%s uses the panel tokens', (name) => {
    const src = readFileSync(join(APP, '..', 'components', 'ui', `${name}.tsx`), 'utf8');
    expect(src).not.toMatch(/(bg|text|border)-(neutral|gray)-\d/);
    expect(src).not.toMatch(/\bbg-white\b/);
  });
});
