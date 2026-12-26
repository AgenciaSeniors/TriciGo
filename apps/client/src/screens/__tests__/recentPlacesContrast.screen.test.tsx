import { describe, expect, it, vi } from 'vitest';
import type { PressableProps } from 'react-native';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { RecentPlacesList } from '@tricigo/ui';
import { contrast, over, parseColour } from './colour';

const interaction = vi.hoisted(() => ({ pressed: false }));
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Pressable: ({ children, ...props }: PressableProps) => (
      <rn.Pressable {...props}>
        {typeof children === 'function' ? children({ pressed: interaction.pressed }) : children}
      </rn.Pressable>
    ),
  };
});

const place = { id: 'a', name: 'Mercado', when: 'Ayer' };

describe.each(['light', 'dark'] as const)('TG-100 recent destinations in %s mode', mode => {
  const surface = mode === 'dark' ? cubanDark.bg : cubanLight.bg;
  it.each([false, true])('keeps the date readable with pressed=%s', async pressed => {
    interaction.pressed = pressed;
    const select = vi.fn();
    await renderScreen(() => <RecentPlacesList mode={mode} places={[place]} onSelect={select} />);
    const button = getButton('Mercado, Ayer');
    const arrow = getByText('›');
    const row = getComputedStyle(arrow.parentElement!);
    const opacity = Number(row.opacity || '1');
    const bg = over(row.backgroundColor, surface.paper);
    for (const label of [getByText(place.name), getByText(place.when), arrow]) {
      const [r, g, b, a] = parseColour(getComputedStyle(label).color);
      const fg = over(`rgba(${r},${g},${b},${a * opacity})`, bg);
      expect.soft(contrast(fg, bg), label.textContent ?? '').toBeGreaterThanOrEqual(4.5);
    }
    if (pressed) expect(bg).not.toBe(over(surface.paper, surface.paper));
    await press(button);
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith(place);
  });

  it('keeps the optional empty message legible on elevated surfaces', async () => {
    await renderScreen(() => <RecentPlacesList mode={mode} places={[]} onSelect={vi.fn()} emptyLabel="Sin destinos" />);
    const color = getComputedStyle(getByText('Sin destinos')).color;
    for (const bg of Object.values(surface)) expect(contrast(color, bg)).toBeGreaterThanOrEqual(4.5);
  });
});
