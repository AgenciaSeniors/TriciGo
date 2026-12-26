// ============================================================
// TG-104: the icon boxes in Perfil, Ajustes and Seguridad came in five or six
// colours and two sizes in both apps. Decision D26: one box (IconTile), and only
// the colours that say something stay, green (safe), amber (attention, a reward)
// and red (blocks or deletes). Every other tone is the brand orange. The rider's
// phone draws ProfileRow and its web version MenuRow: both use the same box.
// The icons stub keeps the color; react-native-web ignores className, so the
// inline styles are what is checked.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { colors } from '@tricigo/theme';
import { renderScreen } from '@tricigo/screen-test/dom';
import { IconTile, ICON_TILE_TINT } from '@tricigo/ui/IconTile';
import { MenuRow } from '@tricigo/ui/MenuRow';
import { ProfileRow } from '@/components/profile/ProfileRow';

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

const STATE = { success: colors.success.DEFAULT, warning: colors.warning.DEFAULT, error: colors.error.DEFAULT } as const;

function box(name: string) {
  const icon = document.querySelector<HTMLElement>(`[data-icon="${name}"]`)!;
  const { width, height, borderTopLeftRadius, backgroundColor } = icon.parentElement!.style;
  return { icon: rgb(icon.getAttribute('data-color')!), width, height, radius: borderTopLeftRadius, tint: rgb(backgroundColor), alpha: rgba(backgroundColor)[3] };
}
const tile = (color: string) => ({ icon: rgb(color), width: '38px', height: '38px', radius: '10px', tint: rgb(color), alpha: 0.1 });

describe.each([['MenuRow', MenuRow], ['ProfileRow', ProfileRow]] as const)('%s', (_name, Row) => {
  it.each(['info', 'neutral', 'primary'] as const)('draws the %s box in the brand orange', async (tone) => {
    await renderScreen(() => <Row icon="settings-outline" label="Ajustes" iconBg={tone} />, {});
    expect(box('settings-outline')).toEqual(tile(colors.primary[500]));
  });

  it.each(['success', 'warning', 'error'] as const)('keeps the %s colour, in the same box', async (tone) => {
    await renderScreen(() => <Row icon="settings-outline" label="Ajustes" iconBg={tone} />, {});
    expect(box('settings-outline')).toEqual(tile(STATE[tone]));
  });

  it('keeps a destructive row red', async () => {
    await renderScreen(() => <Row icon="trash-outline" label="Eliminar" iconBg="primary" destructive />, {});
    expect(box('trash-outline')).toEqual(tile(colors.error.DEFAULT));
  });
});

// Settings still names its colours by hex: those rows follow the same rule.
describe('ProfileRow with a hex tint', () => {
  it.each([
    ['#22C55E', colors.success.DEFAULT],
    ['#F59E0B', colors.warning.DEFAULT],
    ['#EF4444', colors.error.DEFAULT],
    ['#3B82F6', colors.primary[500]],
    ['#FF4D00', colors.primary[500]],
    ['#5C6370', colors.primary[500]],
  ])('%s', async (tint, expected) => {
    await renderScreen(() => <ProfileRow icon="settings-outline" label="Ajustes" tint={tint} />, {});
    expect(box('settings-outline')).toEqual(tile(expected));
  });
});
