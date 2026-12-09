#!/usr/bin/env node
// ============================================================
// Generate the list of Cuban place names that are never a street (TG-105).
//
// The address cleaner (packages/utils/src/addressText.ts and its Edge Function
// copy) has to tell, inside an address like "4JG2+X45, Vedado, Calle 100, La
// Habana" or "402 Santa Catalina, 10 de Octubre, La Habana", which parts are a
// town, a municipality or a neighbourhood and which part is the street.
// Guessing it from the text (a digit, a word like "plaza") failed both ways:
// "10 de Octubre" is a municipality and "San Rafael" is a street. This script
// builds the list from data the project already has:
//
//   - the 16 provinces and 168 municipalities of `cuba_admin_areas` and of
//     packages/utils/src/cuba-geo.ts (CUBA_PROVINCES, CUBA_MUNICIPALITIES);
//   - the OSM place nodes in `cuba_pois` (category 'place', subcategory city,
//     town, village, suburb, neighbourhood or quarter), MINUS every name that
//     is also a street in `street_search_names` ("San Rafael" is a barrio and
//     a street: as a street it stays, so an address that names it keeps it)
//     and every name that starts with a road word ("Calzada Maceo");
//   - the Havana neighbourhoods riders name on their own (HAVANA_RIDER_
//     NEIGHBOURHOODS below, moved here from addressSearch.ts), kept even when a
//     street shares the name ("Lawton", "Santos Suárez");
//   - the other spellings of the official names (ALIASES below).
//
// Names are normalised the way addressText.ts compares them: lower case, no
// accents, single spaces.
//
// Usage (read-only; the publishable key is enough):
//   SUPABASE_URL=https://<project>.supabase.co SUPABASE_KEY=<publishable key> \
//     node scripts/gen-cuban-place-names.mjs
// It writes the same file to the two places below. Commit both.
// ============================================================

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const OUTPUTS = [
  `${root}packages/utils/src/cubanPlaceNames.ts`,
  `${root}supabase/functions/search-places-google/_shared/cuban-place-names.ts`,
];

/** Havana neighbourhoods riders name as a destination on their own (from
 *  addressSearch.ts, where isZoneLevelResult uses them). */
const HAVANA_RIDER_NEIGHBOURHOODS = [
  'vedado', 'nuevo vedado', 'miramar', 'siboney', 'kohly', 'lawton',
  'santos suarez', 'la vibora', 'vibora', 'alamar', 'cojimar', 'santa fe',
  'jaimanitas', 'el cerro', 'luyano', 'casino deportivo', 'reparto flores',
  'buenavista', 'almendares', 'la lisa', 'fontanar', 'mantilla', 'parraga',
];

/** Other spellings of official names: the numerals of "Diez de Octubre" and
 *  "Primero de Enero", the long and short forms of Havana and its old town,
 *  the English name Google uses in some answers. */
const ALIASES = [
  '10 de octubre', '1 de enero', '1ro de enero', 'ciudad de la habana', 'habana', 'havana',
  'habana vieja', 'la habana vieja', 'songo la maya', 'songo-la maya', 'isla de pinos',
];

function norm(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_KEY (publishable key).');
  process.exit(2);
}

async function readAll(path) {
  const rows = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + page - 1}`, 'Range-Unit': 'items' },
    });
    if (!res.ok && res.status !== 206) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
    const batch = await res.json();
    rows.push(...batch);
    if (batch.length < page) return rows;
  }
}

const geoSource = readFileSync(`${root}packages/utils/src/cuba-geo.ts`, 'utf8');
const geoLabels = [...geoSource.matchAll(/label:\s*'([^']+)'/g)].map((m) => norm(m[1]));

const [adminAreas, places, streets] = await Promise.all([
  readAll('cuba_admin_areas?select=name_es&order=name_es'),
  readAll('cuba_pois?select=name&category=eq.place&subcategory=in.(city,town,village,suburb,neighbourhood,quarter)&order=id'),
  readAll('street_search_names?select=norm_bare,norm_disp&order=norm_disp'),
]);

const streetNames = new Set();
for (const s of streets) {
  if (s.norm_bare) streetNames.add(norm(s.norm_bare));
  if (s.norm_disp) streetNames.add(norm(s.norm_disp));
}

const names = new Set();
for (const n of geoLabels) names.add(n);
for (const a of adminAreas) if (a.name_es) names.add(norm(a.name_es));
// A neighbourhood named after a road ("Calzada Maceo", "Avenida López") reads
// as that road in an address: it stays a street.
const ROAD_WORD = /^(?:calle|avenida|ave|calzada|carretera|autopista|paseo|callejon|camino|boulevard|bulevar)\b/;
for (const p of places) {
  if (!p.name || !p.name.trim()) continue;
  const k = norm(p.name);
  if (!streetNames.has(k) && !ROAD_WORD.test(k)) names.add(k);
}
for (const n of HAVANA_RIDER_NEIGHBOURHOODS) names.add(n);
for (const n of ALIASES) names.add(n);
names.delete('');
names.delete('cuba');

const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const today = new Date().toISOString().slice(0, 10);
const lines = [
  '// ============================================================',
  '// Cuban place names that are never a street (TG-105).',
  `// GENERATED on ${today} by scripts/gen-cuban-place-names.mjs. Do not edit by hand:`,
  '// change the script and run it again. The same file lives in',
  '// packages/utils/src/cubanPlaceNames.ts and',
  '// supabase/functions/search-places-google/_shared/cuban-place-names.ts (Deno',
  '// cannot import @tricigo/utils); a test keeps the two identical.',
  '//',
  '// Provinces and municipalities, OSM cities, towns, villages, suburbs,',
  '// neighbourhoods and quarters that are not also a street name, the Havana',
  '// neighbourhoods riders name on their own, and other spellings of the',
  '// official names. Lower case, no accents, single spaces.',
  '// ============================================================',
  '',
  '/** Havana neighbourhoods riders name as a destination on their own. */',
  `export const HAVANA_RIDER_NEIGHBOURHOODS: readonly string[] = ${JSON.stringify(HAVANA_RIDER_NEIGHBOURHOODS)};`,
  '',
  '/** Every place name, sorted. */',
  'export const CUBAN_PLACE_NAMES: readonly string[] = [',
  ...sorted.map((n) => `  ${JSON.stringify(n)},`),
  '];',
  '',
];
for (const out of OUTPUTS) writeFileSync(out, lines.join('\n'));
console.log(`${sorted.length} names (${places.length} OSM place nodes, ${streetNames.size} street names, ${adminAreas.length} admin areas) written to:`);
for (const out of OUTPUTS) console.log(`  ${out.slice(root.length)}`);
