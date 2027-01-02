// The pins of the web's maps and the colours the page reads for them (TG-8).

import { describe, expect, it } from 'vitest';
import { MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { dropoffMarker, pickupMarker, placeMarker, selfMarker, stopMarker } from '../markers';
import { MAP_THEME_CSS } from '../theme';

const THEMES: MapThemeName[] = ['light', 'dark'];

describe('what a screen reader says of a pin', () => {
  it.each([
    ['pickup', pickupMarker('Recogida'), 'Recogida'],
    ['destination', dropoffMarker('Destino'), 'Destino'],
    ['stop', stopMarker(2, 'Parada 2'), 'Parada 2'],
    ['person', selfMarker('Tu ubicación'), 'Tu ubicación'],
  ])('%s: its name, and it is an image', (_, el, name) => {
    expect(el.getAttribute('role')).toBe('img');
    expect(el.getAttribute('aria-label')).toBe(name);
  });

  it('a saved place is a button with the name the person gave it', () => {
    const el = placeMarker('home', 'La casa de mamá', false);
    expect(el.getAttribute('role')).toBe('button');
    expect(el.getAttribute('aria-label')).toBe('La casa de mamá');
    expect(el.querySelector('svg')).not.toBeNull();
  });

  it('a name typed by the person is text, whatever it says', () => {
    const el = placeMarker('other', '<img src=x onerror=alert(1)>', false);
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toBe('<');
    expect(placeMarker('other', '  ', false).textContent).toBe('');
    expect(placeMarker('other', '🏋️ Gimnasio', false).textContent).toBe('🏋');
  });
});

/** The variables of a theme, as the browser resolves them. */
function variables(theme: MapThemeName): Record<string, string> {
  const [light, dark] = MAP_THEME_CSS.split('[data-theme="dark"]');
  const read = (block: string) => Object.fromEntries([...block.matchAll(/(--map-[\w-]+):([^;}]+)/g)].map((m) => [m[1]!, m[2]!]));
  return theme === 'dark' ? { ...read(light!), ...read(dark!) } : read(light!);
}

describe.each(THEMES)('%s: the colours of the pins in CSS', (theme) => {
  it('are the ones of the map', () => {
    const { pickup, dropoff, self, halo, base } = MAP_THEME[theme];
    expect(variables(theme)).toMatchObject({
      '--map-land': base.land,
      '--map-pickup-disc': pickup.disc,
      '--map-pickup-dot': pickup.dot,
      '--map-pickup-rim': pickup.rim,
      '--map-dropoff-fill': dropoff.fill,
      '--map-dropoff-glyph': dropoff.glyph,
      '--map-self-fill': self.fill,
      '--map-self-ring': self.ring,
      '--map-halo-color': halo.color,
      '--map-halo-opacity': String(halo.opacity),
    });
  });

  it('the pickup is a disc of 39 with its white rim and its dot, and the vehicle 44 long', () => {
    expect(variables(theme)).toMatchObject({
      '--map-pickup-size': '39px', '--map-pickup-rim-size': '4.5px', '--map-pickup-dot-size': '13.5px', '--map-vehicle-size': '44px',
    });
  });
});
