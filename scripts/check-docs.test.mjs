import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./check-docs.mjs', import.meta.url));
const screen = 'apps/client/app/(tabs)/places.tsx';
const article = 'docs/help/pasajero/perfil/lugares.es.md';
const feature = { state: 'on', flags: [], screens: [screen], articles: { pasajero: 'perfil/lugares' } };

function help(overrides = {}, body = 'Guarda tus lugares.') {
  const header = { title: 'Lugares', date: '2026-12-18', audience: 'pasajero', features: ['places'], ...overrides };
  return `---\n${JSON.stringify(header)}\n---\n${body}\n`;
}

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'check-docs-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  function file(path, value = '') {
    if (value === null) return rmSync(join(cwd, path));
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), typeof value === 'string' ? value : JSON.stringify(value));
  }
  function registry(features = { places: feature }, pending = [], exceptions = {}) {
    file('docs/features/registry.json', { features, exceptions });
    file('docs/features/pending.json', pending);
  }
  function commit() {
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  }
  function check(expected, ...patterns) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, '--base', 'HEAD'], { cwd, encoding: 'utf8' });
    assert.equal(status, expected, stdout + stderr);
    for (const pattern of patterns) assert.match(stdout + stderr, pattern);
  }
  git('init', '-q');
  file(screen);
  commit();
  registry();
  file('docs/features/places.md', 'How places work.');
  file(article, help());
  return { check, file, registry, commit };
}

test('Spanish and technical notes suffice, missing translations are listed', (t) => {
  const { check, file } = fixture(t);
  file('apps/driver/app/(tabs)/_layout.tsx');
  file('apps/driver/app/public+api.ts');
  file('apps/admin/src/app/_shared/page.tsx');
  file('apps/web/src/app/profile/layout.tsx');
  file('apps/web/src/app/api/example/route.ts');
  check(0, /lugares.en.md/, /lugares.pt.md/);
});

test('untracked Expo and Next pages count, including groups, dynamic paths and the root', (t) => {
  const { check, file } = fixture(t);
  file('apps/driver/app/(tabs)/profile/[id].tsx');
  file('apps/client/app/story.jsx');
  file('apps/web/src/app/(legal)/terms/page.tsx');
  file('apps/admin/src/app/page.js');
  check(1, /profile\/\[id\]/, /story.jsx/, /terms\/page/, /admin\/src\/app\/page.js/);
});

test('the index of the guides is not a guide', (t) => {
  const { check, file } = fixture(t);
  file('docs/help/README.md', '# Help guides');
  check(0);
  file('docs/help/pasajero/README.md', '# Notes');
  check(1, /pasajero\/README.md: expected .es.md/);
});

test('exceptions require a current route and an explanation', (t) => {
  const { check, file, registry } = fixture(t);
  const route = 'apps/web/src/app/redirect/page.tsx';
  registry(undefined, [], { [route]: 'Legacy redirect' });
  check(1, /unknown screen/);
  file(route);
  registry(undefined, [], { [route]: ' ' });
  check(1, /reason/);
  registry(undefined, [], { [route]: 'Legacy redirect' });
  check(0);
});

test('a new feature needs technical notes and Spanish help for each panel role', (t) => {
  const { check, file, registry } = fixture(t);
  const route = 'apps/admin/src/app/places/page.tsx';
  file(route);
  registry({ places: feature, panel: { ...feature, screens: [route], articles: {
    'panel/admin': 'datos/mapa', 'panel/operador': 'datos/mapa',
  } } });
  file('docs/help/panel/admin/datos/mapa.es.md', help({ audience: 'panel/admin', features: ['panel'] }));
  check(1, /features\/panel.md/, /operador\/datos\/mapa.es.md/);
});

test('each surface requires an appropriate audience, even for pending features', (t) => {
  const { check, file, registry } = fixture(t);
  const route = 'apps/driver/app/places.tsx';
  file(route);
  registry({ places: { ...feature, screens: [screen, route] } });
  check(1, /conductor/);
});

test('stale article references, mismatched audiences, empty copy and voseo fail', (t) => {
  const { check, file } = fixture(t);
  file(article, help({ features: ['unknown'], screens: ['gone.tsx'], audience: 'conductor' }, 'Revisá acá.'));
  check(1, /unknown feature/, /unknown screen/, /audience/, /revisá/);
  file(article, help({}, '  '));
  check(1, /empty/);
  file(article, 'Missing metadata');
  check(1, /header/);
  file(article, help());
  file(article.replace('.es.', '.pt.'), help({ features: ['unknown'] }));
  check(1, /unknown feature/);
});

test('baseline can only shrink, even if an old feature id is reused', (t) => {
  const { check, file, registry, commit } = fixture(t);
  registry(undefined, ['places']);
  file('docs/features/places.md', null);
  check(0);
  commit();
  const route = 'apps/client/app/new.tsx';
  file(route);
  registry({ places: { ...feature, screens: [screen, route] } }, ['places']);
  check(1, /new.tsx/);
  registry({ places: feature, next: { ...feature, screens: [route] } }, ['next']);
  check(1, /new pending/);
  registry({ places: { ...feature, screens: [screen, route] } });
  file('docs/features/places.md', 'Current notes.');
  check(0);
  commit();
  registry({ places: { ...feature, screens: [screen, route] } }, ['places']);
  check(1, /new pending/);
});

test('bootstrap cannot exempt routes missing from the base tree', (t) => {
  const { check, file, registry } = fixture(t);
  file('apps/client/app/new.tsx');
  registry({ places: { ...feature, screens: [screen, 'apps/client/app/new.tsx'] } }, ['places']);
  check(1, /new.tsx/);
});

test('a partially documented feature cannot become less complete', (t) => {
  const { check, file, registry, commit } = fixture(t);
  file('docs/features/places.md', null);
  registry(undefined, ['places']);
  commit();
  file(article, null);
  check(1, /removed.*lugares.es.md/);
  file(article, help());
  file('docs/features/places.md', 'Completed');
  check(1, /remove from/);
});

test('malformed headers, empty technical notes and stale references are actionable', (t) => {
  const { check, file, registry } = fixture(t);
  file(article, help({ date: '2026-02-31' }));
  file('docs/features/places.md', ' ');
  registry({ places: { ...feature, screens: [screen, 'gone.tsx'] } });
  check(1, /invalid header/, /empty technical/, /unknown screen/);
  file(article, '---\n{bad json}\n---\nHola');
  registry({ places: { ...feature, state: 'flag' } });
  check(1, /invalid JSON/, /invalid feature/);
});

test('a translated article must have a Spanish source', (t) => {
  const { check, file, registry } = fixture(t);
  registry(undefined, ['places']);
  file(article, null);
  file(article.replace('.es.', '.en.'), help({ title: 'My places' }, 'Select your destination.'));
  check(1, /no Spanish source/);
});

test('renaming a pending article cannot hide removal of existing Spanish copy', (t) => {
  const { check, file, registry, commit } = fixture(t);
  file('docs/features/places.md', null);
  registry(undefined, ['places']);
  commit();
  file(article, null);
  registry({ places: { ...feature, articles: { pasajero: 'perfil/nuevo' } } }, ['places']);
  check(1, /removed.*lugares.es.md/);
  file('docs/help/pasajero/perfil/nuevo.es.md', help());
  check(0);
});

test('a translation of a shared article must name every feature covered in Spanish', (t) => {
  const { check, file, registry } = fixture(t);
  registry({ places: feature, addresses: feature });
  file('docs/features/addresses.md', 'Address handling');
  file(article, help({ features: ['places', 'addresses'] }));
  const en = article.replace('.es.', '.en.');
  file(en, help({}, 'Pick an address.'));
  check(1, /lugares.en.md.*addresses/);
  file(en, help({ features: ['addresses', 'places'] }, 'Pick an address.'));
  check(0);
});

test('a pending screen cannot defer Spanish for a newly declared panel role', (t) => {
  const { check, file, registry, commit } = fixture(t);
  const route = 'apps/admin/src/app/places/page.tsx';
  const admin = { 'panel/admin': 'datos/mapa' };
  const panel = { ...feature, screens: [route], articles: admin };
  file(route);
  registry({ places: feature, panel }, ['panel']);
  commit();
  check(0);

  const articles = { ...admin, 'panel/operador': 'datos/mapa' };
  registry({ places: feature, panel: { ...panel, articles } }, ['panel']);
  check(1, /panel.*operador\/datos\/mapa.es.md/);

  file('docs/help/panel/operador/datos/mapa.es.md', help({ audience: 'panel/operador', features: ['panel'] }));
  check(0, /operador\/datos\/mapa.en.md/, /operador\/datos\/mapa.pt.md/);
});

test('a translated article can move with only Spanish and list the missing translations', (t) => {
  const { check, file, registry, commit } = fixture(t);
  const en = article.replace('.es.', '.en.');
  const pt = article.replace('.es.', '.pt.');
  file(en, help({}, 'Choose a location.'));
  file(pt, help({}, 'Escolha um lugar.'));
  commit();

  registry({ places: { ...feature, articles: { pasajero: 'perfil/destinos' } } });
  for (const old of [article, en, pt]) file(old, null);
  file('docs/help/pasajero/perfil/destinos.es.md', help());
  check(0, /Optional translation: .*destinos.en.md/, /Optional translation: .*destinos.pt.md/);
});
