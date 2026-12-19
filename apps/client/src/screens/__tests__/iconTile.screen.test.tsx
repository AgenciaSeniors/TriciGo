// ============================================================
// TG-104: the icon boxes in Perfil, Ajustes and Seguridad came in five or six
// colours in both apps. Now every box is the brand one: an orange tint with an
// orange outline icon (IconTile). A destructive row keeps its red. The icons
// stub keeps the color; react-native-web ignores className, so the inline
// styles are what is checked.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { colors } from '@tricigo/theme';
import { renderScreen } from '@tricigo/screen-test/dom';
import { IconTile, ICON_TILE_TINT } from '@tricigo/ui/IconTile';
import { MenuRow } from '@tricigo/ui/MenuRow';

vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name?: string; color?: string }) =>
      createElement('span', { 'data-icon': name ?? '', 'data-color': color, 'aria-hidden': true }),
  };
});

function rgb(color: string): string {
  const m = color.match(/[\d.]+/g);
  if (color.startsWith('#')) {
    const h = color.slice(1);
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');
  }
  return (m ?? []).slice(0, 3).join(',');
}

const ORANGE = rgb(colors.primary[500]);
const rgba = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);

describe('IconTile', () => {
  it('is an orange tint with an orange icon', async () => {
    await renderScreen(() => <IconTile icon="shield-checkmark-outline" />, {});
    const icon = document.querySelector<HTMLElement>('[data-icon="shield-checkmark-outline"]')!;
    expect(rgb(icon.getAttribute('data-color')!)).toBe(ORANGE);
    const box = icon.parentElement!;
    expect(rgba(box.style.backgroundColor)).toEqual(rgba(ICON_TILE_TINT.light));
  });
});

describe('MenuRow', () => {
  it.each(['success', 'info', 'warning', 'neutral', 'primary'] as const)(
    'draws the %s box in the brand orange',
    async (tone) => {
      await renderScreen(() => <MenuRow icon="settings-outline" label="Ajustes" iconBg={tone} />, {});
      const icon = document.querySelector<HTMLElement>('[data-icon="settings-outline"]')!;
      expect(rgb(icon.getAttribute('data-color')!)).toBe(ORANGE);
      expect(rgba(icon.parentElement!.style.backgroundColor)).toEqual(rgba(ICON_TILE_TINT.light));
    },
  );

  it('keeps a destructive row red', async () => {
    await renderScreen(() => <MenuRow icon="trash-outline" label="Eliminar" iconBg="error" destructive />, {});
    const icon = document.querySelector<HTMLElement>('[data-icon="trash-outline"]')!;
    expect(rgb(icon.getAttribute('data-color')!)).toBe(rgb(colors.error.DEFAULT));
  });
});
