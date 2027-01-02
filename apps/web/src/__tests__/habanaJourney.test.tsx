import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import HomePage from '../app/page';
import JourneyHome from '../components/journey/JourneyHome';
import HomeClient from '../app/HomeClient';
import { mixForChapter } from '../components/journey/ambience';
import { chooseQuality, measuredRate, roadPose } from '../components/journey/model';

describe('Havana story', () => {
  it('preserves passenger booking and lets visitors bypass the story without JS', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<JourneyHome />);
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(host.querySelector('[data-chapter="1"] a[href="/book"]')).toBeTruthy();
    expect(host.querySelectorAll('[data-chapter]')).toHaveLength(9);
    expect(host.querySelector('picture source')?.getAttribute('srcset')).toContain('vertical-lite');
    expect(host.querySelector('picture img')?.getAttribute('src')).toContain('parada-lite');
    expect(host.querySelector('a[href="#servicios"]')).toBeTruthy();
    expect(host.querySelector('#servicios')).toBeTruthy();
    expect(host.querySelector('audio[src], video, img[src$="viajeros.webp"]')).toBeNull();
  });

  it('uses the short Malecón opening without mounting the scroll journey', () => {
    const markup = renderToStaticMarkup(<HomeClient />);
    expect(markup).not.toContain('data-journey');
    expect(markup).toContain('data-coast');
    expect(markup).toContain('viajeros-lite.webp');
    expect(markup).not.toContain('ventanilla.webp');
  });

  it('only opts in on the local development server', async () => {
    try {
      vi.stubEnv('TG505_JOURNEY', '1');
      vi.stubEnv('NODE_ENV', 'production');
      expect(renderToStaticMarkup(await HomePage())).not.toContain('data-journey');
      vi.stubEnv('NODE_ENV', 'development');
      const preview = renderToStaticMarkup(await HomePage());
      expect(preview).toContain('data-journey');
      expect(preview).toContain('application/ld+json');
      vi.stubEnv('TG505_JOURNEY', '0');
      expect(renderToStaticMarkup(await HomePage())).not.toContain('data-journey');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('starts conservatively, respects data saving and does not assume a fast device', () => {
    expect(chooseQuality('auto', {})).toBe('lite');
    expect(chooseQuality('auto', { mbps: 12, cores: 2 })).toBe('standard');
    expect(chooseQuality('auto', { mbps: 12, memory: 8, cores: 8 })).toBe('full');
    expect(chooseQuality('auto', { mbps: 7, effectiveType: '2g' })).toBe('lite');
    expect(chooseQuality('auto', { mbps: 12, rtt: 650 })).toBe('lite');
    expect(chooseQuality('full', { saveData: true })).toBe('lite');
    expect(chooseQuality('lite', { mbps: 14 })).toBe('lite');
    expect(chooseQuality('auto', { mbps: 15, cellular: true })).toBe('standard');
  });

  it('ignores cached responses and tiny samples when estimating transfer rate', () => {
    expect(measuredRate(0, 1)).toBeUndefined();
    expect(measuredRate(300, 350)).toBeUndefined();
    expect(measuredRate(80000, 0)).toBeUndefined();
    expect(measuredRate(500000, 1000)).toBe(4);
  });

  it('brings up the surf on the coast and lets it recede at the doorstep', () => {
    expect(mixForChapter(5).sea).toBeGreaterThan(mixForChapter(2).sea);
    expect(mixForChapter(6).sea).toBeGreaterThan(mixForChapter(9).sea);
    expect(mixForChapter(9).cue).toBeGreaterThan(0);
    for (const n of [1, 2, 3, 4, 7, 8, 9]) expect(mixForChapter(n).sea).toBe(0);
    for (const n of [2, 3, 7, 8]) expect(mixForChapter(n).cue).toBe(0);
    for (let scene = 1; scene <= 9; scene++) {
      for (const level of Object.values(mixForChapter(scene))) {
        expect(level).toBeGreaterThanOrEqual(0);
        expect(level).toBeLessThanOrEqual(1);
      }
    }
  });

  it('keeps wheel rotation tied to road distance and clamps the scroll range', () => {
    const a = roadPose(0, 0), b = roadPose(1, 0), c = roadPose(1, 1);
    expect(roadPose(0, -2)).toEqual(a);
    expect(roadPose(1, 2)).toEqual(c);
    expect(b.road).toBeGreaterThan(a.road);
    expect(c.road).toBeGreaterThan(b.road);
    expect(c.bay).toBeLessThan(c.road);
    expect(c.angle).toBeCloseTo((c.road + c.travel) / 147);
  });
});

it('keeps the feature guide separate from booking, emergency calls and payments', () => {
  const root = document.createElement('main');
  root.innerHTML = renderToStaticMarkup(<HomeClient />);
  for (const id of ['funciones','para-otra-persona','seguridad','tricicoin','empresas','conductores']) {
    expect(root.querySelectorAll('#' + id)).toHaveLength(1);
  }
  const portraits = root.querySelectorAll('#por-que button[data-person]');
  expect(Array.from(portraits, p => p.getAttribute('data-person'))).toEqual(['nena','pancho','yoel','keyla']);
  expect(root.querySelectorAll('#por-que h3')).toHaveLength(4);
  const topics = root.querySelectorAll('#funciones button[aria-controls="moment"]');
  expect(topics).toHaveLength(5);
  expect(root.querySelector('#funciones #para-otra-persona')).toBeTruthy();
  expect(root.querySelector('#funciones')?.textContent).not.toContain('2.0.0');
  expect(root.querySelectorAll('[data-topic]')).toHaveLength(4);
  expect(root.querySelectorAll('#seguridad article img')).toHaveLength(3);
  expect(root.querySelector('#para-otra-persona')?.getAttribute('aria-controls')).toBe('moment');
  expect(root.querySelector('#para-otra-persona :is(form,input)')).toBeNull();
  expect(root.querySelector('#seguridad a[href^="tel:"]')).toBeNull();
  expect(root.querySelector('#tricicoin button[aria-controls="wallet-story"]')).toBeTruthy();
  expect(root.querySelector('#empresas a[href="/empresas/registro"]')).toBeTruthy();
  expect(root.querySelector('#conductores a[href="/conductores"]')).toBeTruthy();
});
