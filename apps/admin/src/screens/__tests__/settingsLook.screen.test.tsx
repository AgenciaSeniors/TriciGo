// TG-155: the /settings/* pages wear the redesign: the panel's page header
// (back to Ajustes, eyebrow, display title) and a skeleton while loading,
// never a bare "Cargando…" line.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { SettingsHeader, SettingsSkeleton } from '@/components/panel/SettingsHeader';

const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const SETTINGS = join(__dirname, '..', '..', 'app', 'settings');
const pages = readdirSync(SETTINGS)
  .filter((d) => statSync(join(SETTINGS, d)).isDirectory())
  .map((d) => [d, readFileSync(join(SETTINGS, d, 'page.tsx'), 'utf8')] as const);

describe('settings pages', () => {
  it.each(pages)('/settings/%s uses the panel header', (_name, src) => {
    expect(src).toContain('<SettingsHeader');
    expect(src).not.toMatch(/<h1 className="text-3xl/);
  });

  it.each(pages)('/settings/%s shows a skeleton, not a loading line', (_name, src) => {
    expect(src).not.toContain("t('common.loading')");
  });

  // TG-155 review (R5): the absence of the old line is not enough; a page that loads draws a skeleton.
  it.each(pages)('/settings/%s draws a skeleton while it loads', (_name, src) => {
    // DataTable draws its own while `loading`.
    if (/\bloading\b/.test(src)) expect(src).toMatch(/<(SettingsSkeleton|SettingsSkeletonRow|AdminTableSkeleton)\b|<DataTable[\s\S]*?\bloading=/);
  });
});

describe('SettingsHeader', () => {
  it('goes back to Ajustes, with the eyebrow and the display title', async () => {
    await renderScreen(() => <SettingsHeader title="Zonas" description="Las zonas de la ciudad" actions={<button>Crear</button>} />);
    const back = document.querySelector('a[href="/settings"]')!;
    expect(back.textContent).toContain(at('settings.back_to_settings'));
    expect(document.body.textContent).toContain(at('settings_hub.page_eyebrow'));
    const h1 = document.querySelector('h1')!;
    expect(h1.textContent).toBe('Zonas');
    expect(h1.className).toContain('font-display');
    expect(document.body.textContent).toContain('Las zonas de la ciudad');
    expect(document.querySelector('button')!.textContent).toBe('Crear');
  });

  it('the skeleton says it is loading to a screen reader', async () => {
    await renderScreen(() => <SettingsSkeleton />);
    expect(document.querySelector('[role="status"][aria-label="Cargando datos"]')).not.toBeNull();
  });
});
