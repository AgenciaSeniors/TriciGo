// ============================================================
// Where TriciGo works, said honestly (TG-124).
//
// Decided by the owner on 2026-12-18: the texts center on La Habana with the
// line «Hoy funcionamos sobre todo en La Habana». The web stops promising
// service in "toda Cuba" or "las 16 provincias", the JSON-LD claims InStock only
// on La Habana pages, the Isla de la Juventud is counted apart, and the home
// FAQ links to the coverage explanation.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => ({ ok: false, reason: 'empty' }) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import TransporteHubPage, { metadata as hubMetadata } from '../app/transporte/page';
import ProvincePage from '../app/transporte/[provincia]/page';
import CityPage from '../app/transporte/[provincia]/[ciudad]/page';
import { getAllProvinceSlugs } from '../lib/coverage';
import { getAllCityParams, getCityBySlug } from '../lib/cities';
import { PROVINCE_CONTENT } from '../lib/coverage-content';
import { HOME_FAQS } from '../lib/home-faq';
import { COVERAGE_ANCHOR, COVERAGE_LINE, COVERAGE_PATH, CUBA_DIVISION } from '../lib/coverageClaim';
import esWeb from '@tricigo/i18n/locales/es/web.json';
import enWeb from '@tricigo/i18n/locales/en/web.json';
import ptWeb from '@tricigo/i18n/locales/pt/web.json';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const WEB_SRC = [resolve(__dirname, '..'), resolve(process.cwd(), 'src'), resolve(process.cwd(), 'apps/web/src')].find((p) =>
  existsSync(join(p, 'app/transporte/page.tsx')),
)!;
const ADMIN_SRC = resolve(WEB_SRC, '../../admin/src');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(p));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(p);
    }
  }
  return out;
}

/** The text of a file without its comments, so a code comment is not a claim. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const SIXTEEN = /\b16\s+(provincias|provinces|províncias)\b/i;
const WHOLE_CUBA = /(en|em) toda Cuba|all over Cuba|all of Cuba|throughout Cuba/i;

describe('no promise of service in the whole country', () => {
  it('no web or panel page says "16 provincias" or "toda Cuba" about the service', () => {
    const hits: string[] = [];
    for (const file of [...sourceFiles(WEB_SRC), ...sourceFiles(ADMIN_SRC)]) {
      const text = withoutComments(readFileSync(file, 'utf8'));
      if (SIXTEEN.test(text)) hits.push(`${relative(WEB_SRC, file)}: 16 provincias`);
    }
    for (const file of sourceFiles(WEB_SRC)) {
      const text = withoutComments(readFileSync(file, 'utf8'));
      if (WHOLE_CUBA.test(text)) hits.push(`${relative(WEB_SRC, file)}: toda Cuba`);
    }
    expect(hits).toEqual([]);
  });

  it.each([
    ['es', esWeb],
    ['en', enWeb],
    ['pt', ptWeb],
  ])('web.json %s does not promise the whole country', (_lng, json) => {
    const text = JSON.stringify(json);
    expect(text).not.toMatch(SIXTEEN);
    expect(text).not.toMatch(WHOLE_CUBA);
  });

  it('the about text in the three languages centers on La Habana', () => {
    const about = (j: unknown) => (j as { profile: { about_description: string } }).profile.about_description;
    expect(about(esWeb)).toContain('sobre todo en La Habana');
    expect(about(enWeb)).toContain('mostly in Havana');
    expect(about(ptWeb)).toContain('sobretudo em Havana');
  });
});

describe('InStock only on La Habana pages', () => {
  const ALLOWED = new Set(['app/transporte/aeropuerto-la-habana/[destino]/page.tsx']);

  it('no other page claims schema.org/InStock', () => {
    const claims = sourceFiles(WEB_SRC)
      .filter((f) => readFileSync(f, 'utf8').includes('schema.org/InStock'))
      .map((f) => relative(WEB_SRC, f).split('\\').join('/'));
    expect(claims.filter((f) => !ALLOWED.has(f))).toEqual([]);
  });

  it('the home JSON-LD has no availability claim and is still a Service with an Offer', () => {
    const home = readFileSync(join(WEB_SRC, 'app/page.tsx'), 'utf8');
    expect(home).not.toMatch(/availability\s*:/);
    expect(home).toContain("'@type': 'Service'");
    expect(home).toContain("'@type': 'Offer'");
  });
});

describe('the coverage explanation', () => {
  it('the hub explains where the service runs, under its anchor, with the province count apart', async () => {
    const html = renderToString(await TransporteHubPage());
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const section = doc.getElementById(COVERAGE_ANCHOR);
    expect(section).not.toBeNull();
    expect(section!.textContent).toContain(COVERAGE_LINE);
    expect(section!.textContent).toContain(CUBA_DIVISION);
    expect(String(hubMetadata.description)).toContain(COVERAGE_LINE);
    expect(String(hubMetadata.description)).not.toMatch(SIXTEEN);
  });

  it('the home FAQ links to the coverage explanation', () => {
    const faq = HOME_FAQS.find((f) => f.link?.href === COVERAGE_PATH);
    expect(faq).toBeDefined();
    expect(faq!.a).toContain(COVERAGE_LINE);
    const home = readFileSync(join(WEB_SRC, 'app/HomeClient.tsx'), 'utf8');
    expect(home).toContain('f.link');
  });
});

describe('province and city pages say it honestly', () => {
  it.each(getAllProvinceSlugs())('/transporte/%s carries the coverage note', async (provincia) => {
    const html = renderToString(await ProvincePage({ params: Promise.resolve({ provincia }) }));
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const note = doc.querySelector('[data-coverage-note]');
    expect(note, provincia).not.toBeNull();
    expect(note!.textContent).toContain(COVERAGE_LINE);
    expect(note!.querySelector(`a[href="${COVERAGE_PATH}"]`)).not.toBeNull();
    if (provincia === 'la-habana') expect(note!.textContent).not.toContain('empezando');
    else expect(note!.textContent).toContain('el servicio está empezando y depende de que haya conductores cerca');
  });

  it.each(getAllCityParams().map((c) => [c.provincia, c.ciudad]))('/transporte/%s/%s carries the coverage note', async (provincia, ciudad) => {
    const html = renderToString(await CityPage({ params: Promise.resolve({ provincia, ciudad }) }));
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const note = doc.querySelector('[data-coverage-note]');
    expect(note).not.toBeNull();
    expect(note!.textContent).toContain(COVERAGE_LINE);
    if (provincia === 'la-habana') expect(note!.textContent).not.toContain('empezando');
    else expect(note!.textContent).toContain('empezando');
  });
});

// The place copy itself (TG-124): outside La Habana, the note under the intro
// says the service is starting (tested above). The intro describes the place and
// never presents the service as running there; repeating the note's sentence in
// every intro made the 38 intros read alike (publicCopy.test.ts, TG-129). Any
// text that tells you to order, open the app or check coverage says it depends
// on drivers being near. La Habana keeps saying it works there.
describe('province and city copy outside La Habana', () => {
  const NEAR = /conductores cerca/;
  /** A text that sends you to order or to the app. */
  const ORDERING = /\b(pid[eo]s?|pide|pedir|abr(e|es|ir) la app|descarga la app|disponibilidad|cobertura|revisa en la app|consulta)\b/i;
  /** Phrasings that present the service as already running in the place. */
  const RUNNING = /\bconecta\b|acerca el transporte|lleva el transporte|opera en|se hace (más )?simple|más fácil con TriciGo|ahora es más/i;

  const provinces = Object.entries(PROVINCE_CONTENT).map(([value, c]) => ({ place: value, havana: value === 'la_habana', content: c }));
  const cities = getAllCityParams().map(({ provincia, ciudad }) => {
    const city = getCityBySlug(provincia, ciudad)!;
    return { place: `${provincia}/${ciudad}`, havana: city.provinceValue === 'la_habana', content: city.content };
  });
  const places = [...provinces, ...cities];
  const outside = places.filter((p) => !p.havana);

  it('covers the 15 provinces outside La Habana, the Isla and 22 cities', () => {
    expect(provinces.filter((p) => !p.havana)).toHaveLength(15);
    expect(cities.filter((p) => !p.havana)).toHaveLength(22);
  });

  it.each(outside.map((p) => [p.place, p.content.intro]))('%s intro describes the place and does not say the service runs there', (_place, intro) => {
    expect(intro).not.toMatch(RUNNING);
    expect(intro).not.toContain('empezando');
    if (ORDERING.test(intro)) expect(intro).toMatch(NEAR);
  });

  it.each(outside.map((p) => [p.place, p.content.faqs]))('%s FAQ answers that send you to order also say it depends on drivers near', (_place, faqs) => {
    for (const f of faqs) {
      expect(f.a, f.q).not.toMatch(RUNNING);
      if (ORDERING.test(f.a)) expect(f.a, f.q).toMatch(NEAR);
    }
  });

  it('La Habana keeps saying the service works there', () => {
    const habana = PROVINCE_CONTENT.la_habana;
    expect(habana.intro).toContain('Pide tu viaje desde la app');
    expect(habana.intro).not.toContain('empezando');
    for (const p of places.filter((x) => x.havana)) {
      expect(p.content.intro, p.place).not.toContain('empezando');
    }
  });
});
