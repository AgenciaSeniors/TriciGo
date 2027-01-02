import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import HomeClient from '../app/HomeClient';
import { ServiceStory } from '../components/ServiceStory';
import { RideDemo } from '../components/RideDemo';
import { gestureAt, pitchAt, position, rides, shotSeconds, type Driver } from '../components/pickupMotion';
import { SERVICES } from '../lib/services';

const drivers = Object.keys(rides) as Driver[];

it.each(drivers)('keeps both tyres of %s on the road while approaching, waiting and departing', (name) => {
  const { front, rear, stop, driveTime, horizon, height } = rides[name];
  const [x, y, scale] = stop;
  let prev = position(name, 0);
  for (let frame = 1; frame <= shotSeconds * 30; frame++) {
    const pos = position(name, frame / 30);
    expect(pos.x).toBeLessThanOrEqual(prev.x);
    expect(pos.distance).toBeGreaterThanOrEqual(prev.distance);
    for (const wheel of [front, rear]) {
      const tyreY = pos.y + (wheel[6] - front[6]) * pos.scale;
      const parkedY = y + (wheel[6] - front[6]) * scale;
      expect((tyreY - horizon) / (parkedY - horizon)).toBeCloseTo(pos.scale / scale);
      expect(tyreY).toBeGreaterThan(horizon);
      expect(tyreY).toBeLessThan(720);
    }
    prev = pos;
  }
  expect(position(name, driveTime)).toEqual({ x, y, scale, distance: 0 });
  expect(position(name, 4.4)).toEqual(position(name, driveTime));
  expect(prev.distance).toBeGreaterThan(0);
  expect(y - front[6] * scale).toBeGreaterThan(0);
  expect(y + (height - front[6]) * scale).toBeLessThan(720);
});

it.each(drivers)('lets %s brake, greet the passenger and lower the arm before moving', (name) => {
  const stop = rides[name].driveTime;
  expect(pitchAt(name, stop)).toBeGreaterThan(0);
  expect(Math.abs(pitchAt(name, stop + 1))).toBeLessThan(.001);
  expect(pitchAt(name, 5)).toBeLessThan(0);
  expect(gestureAt(name, stop + .24).blink).toBeCloseTo(1);
  expect(Math.abs(gestureAt(name, stop + .62).angle)).toBeLessThan(.3);
  expect(gestureAt(name, 4.48).angle).toBeCloseTo(gestureAt(name, 0).angle);
});

it('renders the Malecón and keeps booking and store links usable before hydration', () => {
  const page = document.createElement('main');
  page.innerHTML = renderToStaticMarkup(<HomeClient />);
  const hero = page.querySelector('[data-coast]')!;
  expect(page.querySelectorAll('h1')).toHaveLength(1);
  expect(hero.querySelector('h1 em')?.textContent).toBeTruthy();
  expect(hero.querySelector('a[href="/book"]')).toBeTruthy();
  expect(hero.querySelectorAll('a[target="_blank"]')).toHaveLength(2);
  expect(hero.querySelector('img[src$="viajeros-lite.webp"]')).toBeTruthy();
  expect(hero.querySelector('img[src$="bahia-lite.webp"]')).toBeTruthy();
  expect(hero.querySelector('img[src$="muro-lite.webp"]')).toBeTruthy();
  expect(hero.querySelectorAll('button[aria-haspopup="dialog"] img')).toHaveLength(2);
  expect(hero.querySelector('audio, video, select, [data-journey]')).toBeNull();
  expect(page.querySelectorAll('[data-how] ol button')).toHaveLength(4);
  expect(page.querySelectorAll('[data-how] ol p')).toHaveLength(4);
  expect(page.querySelector('[data-how] [data-step="1"] img')?.getAttribute('src')).toContain('yoel-habla.webp');
  expect(page.querySelector('[data-how] [data-step="1"] img:nth-of-type(1)[src*="app-pick.webp"]')).toBeTruthy();
  expect(page.querySelectorAll('[data-how] img[src*="/escenas/app-"]')).toHaveLength(1);
  expect(page.innerHTML).not.toMatch(/02-home\.png|images\/vehicles\/\w+\.png/);
  for (const service of SERVICES) {
    expect(service.img).toBe('/images/vehicles/selection/' + service.slug + '.png');
    expect(page.querySelector(`a[href="/${service.slug}"] img[alt=""]`)).toBeTruthy();
  }
});

it('respects manual pause across re-entry, finishes once and handles reduced motion changes', async () => {
  let intersect!: (visible: boolean) => void;
  let change!: () => void;
  const media = {
    matches: false,
    addEventListener: (_: string, listener: () => void) => { change = listener; },
    removeEventListener: vi.fn(),
  };
  const disconnect = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = (visible) => cb([{ isIntersecting: visible }]);
    }
    observe() {}
    disconnect = disconnect;
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  const state = () => container.querySelector('figure')?.dataset.motion;
  const click = () => act(() => container.querySelector<HTMLButtonElement>('figcaption button')!.click());
  try {
    await act(() => root.render(<RideDemo />));
    expect(state()).not.toBe('running');
    await act(() => intersect(true));
    expect(state()).toBe('running');
    await act(() => intersect(false));
    expect(state()).toBe('paused');
    await act(() => intersect(true));
    const intro = container.querySelector('[data-cast]')!;
    await act(() => { intro.querySelector('b')!.dispatchEvent(new Event('animationend', { bubbles: true })); });
    expect(container.querySelector('figure')?.dataset.intro).toBe('true');
    await act(() => { intro.dispatchEvent(new Event('animationend', { bubbles: true })); });
    expect(container.querySelector('figure')?.dataset.intro).toBe('false');
    await click();
    const choices = container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
    expect(choices).toHaveLength(4);
    await act(() => choices[3]!.click());
    expect(container.querySelector('figure')?.dataset.intro).toBe('false');
    expect(container.textContent).toContain('Mariela');
    expect(container.querySelector('[data-journey] image')?.getAttribute('href')).toContain('confort@3x.png');
    await act(() => choices[1]!.click());
    expect(container.textContent).toContain('Yani');
    expect(container.querySelector('[data-journey] image')?.getAttribute('href')).toContain('moto@3x.png');
    await act(() => intersect(false));
    await act(() => intersect(true));
    expect(state()).toBe('paused');
    await click();
    expect(state()).toBe('running');
    await act(() => { container.querySelector('[data-journey]')!.dispatchEvent(new Event('animationend', { bubbles: true })); });
    expect(state()).toBe('finished');
    await click();
    expect(state()).toBe('running');
    media.matches = true;
    await act(() => change());
    expect(state()).toBe('static');
    expect(container.querySelector<HTMLButtonElement>('figcaption button')?.disabled).toBe(true);
    expect(container.querySelector('figure')?.dataset.intro).toBe('true');
    await act(() => container.querySelectorAll<HTMLButtonElement>('figcaption button')[1]!.click());
    expect(container.querySelector('figure')?.dataset.intro).toBe('false');
    expect(state()).toBe('static');
    expect(container.querySelectorAll('ol li')).toHaveLength(3);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(disconnect).toHaveBeenCalled();
  expect(media.removeEventListener).toHaveBeenCalled();
});

it('uses different moments for the home cards and opens the matching delivery and driver examples', async () => {
  const home = renderToStaticMarkup(<HomeClient />);
  expect(home).toContain('/paseo/parada-lite.webp');
  expect(home).toContain('/escenas/recepcion.webp');
  const sections = document.createElement('main');
  sections.innerHTML = home;
  const crew = sections.querySelector('#conductores img');
  expect(crew?.getAttribute('src')).toBe('/images/blog/bienvenidos-tricigo-cuba.webp');
  expect(home).not.toContain('/escenas/piquera.webp');
  expect(home).toContain('/paseo/casa-lite.webp');
  expect(home).toContain('/escenas/familia.webp');
  expect(home).not.toMatch(/escenas\/(entrega|equipo|jornada)\.webp/);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const click = () => act(() => container.querySelector('button')!.click());
  try {
    await act(() => root.render(<ServiceStory key="delivery" story="entrega" />));
    expect(container.textContent).not.toContain('4826');
    await click();
    expect(container.textContent).toContain('4826');
    expect(container.querySelector('img')?.getAttribute('src')).toContain('entrega.webp');
    await act(() => root.render(<ServiceStory key="driver" story="jornada" />));
    expect(container.querySelector('img')?.getAttribute('src')).toContain('jornada.webp');
    await click();
    expect(container.querySelector('img')?.getAttribute('src')).toContain('malecon.webp');
    await click();
    expect(container.querySelector('img')?.getAttribute('src')).toContain('jornada.webp');
    await act(() => root.render(<ServiceStory key="team" story="equipo" />));
    expect(container.querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
    await click();
    expect(container.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[data-story] > div:last-child > div:last-child b')?.textContent).toBe('3');
    expect(container.textContent).not.toContain('CUP');
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
