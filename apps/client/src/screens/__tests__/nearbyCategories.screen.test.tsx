import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';

// Keep the font boundary stub, exposing the color the real icon receives.
vi.mock('@expo/vector-icons', async (importOriginal) => ({
  ...await importOriginal<typeof import('@expo/vector-icons')>(),
  Ionicons: ({ name, color }: { name: string; color: string }) =>
    <span data-icon={`Ionicons:${name}`} style={{ color }} aria-hidden="true" />,
}));

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('nearby categories (TG-104)', { timeout: 30_000 }, () => {
  it('shows eight labeled outline icons in equal boxes, all in brand orange', async () => {
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true });
    for (const label of ['Hospitales', 'Farmacias', 'Restaurantes', 'Hoteles', 'Parques', 'Terminales', 'Bancos', 'Cafeterías']) {
      const button = getButton(label);
      expect(button.textContent).toContain(label);
      const icon = button.querySelector<HTMLElement>('[data-icon]')!;
      expect(icon.getAttribute('data-icon')).toMatch(/-outline$/);
      expect(icon.style.color).toBe('rgb(255, 77, 0)');
      expect(icon.parentElement?.style.width).toBe('48px');
      expect(icon.parentElement?.style.height).toBe('48px');
      expect(icon.parentElement?.style.backgroundColor).toBe('rgba(255, 77, 0, 0.1)');
    }
  });
});
