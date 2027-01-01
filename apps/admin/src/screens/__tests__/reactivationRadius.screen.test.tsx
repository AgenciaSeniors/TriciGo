// ============================================================
// Panel: how far the reminder to offline drivers goes, in Settings → Platform config
// (app/settings/platform-config/page.tsx, reactivation_push_radius_km, 00877, TG-33).
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

import PlatformConfigPage from '@/app/settings/platform-config/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function Page() {
  return (
    <AdminToastProvider>
      <PlatformConfigPage />
    </AdminToastProvider>
  );
}

const KEY = 'reactivation_push_radius_km';
const label = () => tr(`platform_config.${KEY}`, { ns: 'admin' });

let backend: FakeSupabase;
let saved: FakeRequest[];

beforeEach(() => {
  backend = installFakeSupabase();
  saved = [];
  backend.onPath('/rest/v1/platform_config', (req) => {
    if (req.method === 'POST') {
      saved.push(req);
      return new Response(null, { status: 201 });
    }
    return json([{ key: KEY, value: 30 }]);
  });
});

describe('panel: the distance of the reminder to offline drivers', () => {
  it('shows it as a number with its label and its help', async () => {
    await renderScreen(Page);

    const field = getField(label());
    expect(field.value).toBe('30');
    expect(field.getAttribute('type')).toBe('number');
    expect(screenText()).toContain(tr(`platform_config.${KEY}_help`, { ns: 'admin' }));
  });

  it('saves 0, which is no limit', async () => {
    await renderScreen(Page);

    const field = getField(label());
    await typeInto(field, '0');
    await press(field.parentElement!.querySelector('button')!);

    expect(saved.map((req) => req.body)).toEqual([{ key: KEY, value: '0' }]);
  });
});
