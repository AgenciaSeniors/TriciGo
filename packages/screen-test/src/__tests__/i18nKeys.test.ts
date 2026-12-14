// The translation key scanner the apps use (TG-92): each guard seen failing on
// a planted offender. The apps' own tests are apps/<app>/src/__tests__/i18nKeys.test.ts.

import { describe, expect, it } from 'vitest';
import { LANGUAGES, checkDefaults, checkStrings, checkUses, scanSource, type Resources } from '../i18nKeys';

describe('the translation key scanner', () => {
  const res: Resources = {
    es: { common: { ok: 'Aceptar', hi: 'Hola, {{name}}' }, rider: { trip: { count_one: '{{count}} viaje', count_many: '{{count}} viajes', count_other: '{{count}} viajes' }, a: 'A' } },
    en: { common: { ok: 'OK', hi: 'Hi, {{name}}' }, rider: { trip: { count_one: '{{count}} trip', count_other: '{{count}} trips' }, a: 'A' } },
    pt: { common: { ok: 'OK', hi: 'Olá, {{nome}}' }, rider: { trip: { count_one: '{{count}} viagem', count_many: '{{count}} viagens', count_other: '{{count}} viagens' } } },
  };
  const keys = (source: string, file = 'x.tsx') => scanSource(source, file).uses.map((u) => `${u.ns}:${u.key}`);

  it('binds each t to the hook in its own component, aliases included', () => {
    const source = `
      function A() { const { t } = useTranslation('common'); return t('ok'); }
      function B() { const { t, i18n } = useTranslation('rider'); const { t: tc } = useTranslation('common'); return t('a') + tc('ok'); }`;
    expect(keys(source)).toEqual(['common:ok', 'rider:a', 'common:ok']);
  });

  it('lets a prefix or an ns option win, and reads i18next.t in common', () => {
    const source = `
      function A() { const { t } = useTranslation('rider'); return t('common:ok') + t('ok', { ns: 'common' }); }
      const x = i18next.t('hi') + i18next.t('rider:a');`;
    expect(keys(source)).toEqual(['common:ok', 'common:ok', 'common:hi', 'rider:a']);
  });

  it('ignores functions that are not a translate function', () => {
    expect(keys(`function A(set) { set('ok'); const t = (k) => k; return t('ok'); }`)).toEqual([]);
  });

  it('gives a t parameter the namespace of the file, and asks for { ns } when the hooks disagree', () => {
    const one = `function f(t) { return t('a'); }\nfunction C() { const { t } = useTranslation('rider'); return f(t); }`;
    expect(keys(one)).toEqual(['rider:a']);
    const two = `${one}\nfunction D() { const { t } = useTranslation('common'); return t('ok'); }`;
    expect(scanSource(two, 'x.tsx').unresolved).toEqual([expect.stringContaining("cannot tell the namespace of t('a')")]);
    expect(scanSource(`function f(t) { return t('a', { ns: 'rider' }); }`, 'x.ts').unresolved).toEqual([]);
  });

  it('reads keys held in *Key properties and dotted key values', () => {
    const source = `const ITEMS = [{ labelKey: 'trip.count', key: 'trip.count_one' }, { key: 'cash', storageKey: 'tricigo_lang' }];
      function C() { const { t } = useTranslation('rider'); return ITEMS.map((i) => t(i.labelKey)); }`;
    expect(keys(source)).toEqual(['rider:trip.count', 'rider:trip.count_one']);
    expect(scanSource(`const A = { labelKey: 'trip.count' };`, 'm.ts').unresolved).toHaveLength(1);
    expect(scanSource(`const A = { labelKey: 'trip.count' };`, 'm.ts', 'rider').uses).toHaveLength(1);
    // A dotted value that is not a translation key gets a hint, not a bare "missing".
    expect(checkUses(scanSource(`const A = [{ key: 'foto.png' }];`, 'm.ts', 'rider').uses, res)).toEqual([
      'm.ts:1: rider:foto.png is missing in es, en, pt (read from a *Key or dotted key: property; if it is not a translation key, rename the property)',
    ]);
  });

  it('reads each literal of a key picked with ?:, ?? or ||, through casts', () => {
    const uses = scanSource(
      `function C() { const { t } = useTranslation('rider'); return [t(on ? 'trip.on' : ('trip.off' as const), { count }), t(k ?? 'trip.fallback'), t(\`trip.\${k}\`)]; }`,
      'x.tsx',
    ).uses;
    expect(uses.map((u) => `${u.key}:${u.plural}`)).toEqual(['trip.on:true', 'trip.off:true', 'trip.fallback:false']);
  });

  it('takes a t received as a parameter with another name when it is typed as a translate function', () => {
    const source = `type Translate = (key: string) => string;
      export function f(tc: Translate, tx: LedgerTransaction) { tx('trip.count'); return tc('common:ok'); }`;
    expect(keys(source, 'x.ts')).toEqual(['common:ok']);
  });

  it('flags a helper that hands its parameter to t as the key', () => {
    const arrow = scanSource(`const tr = (key: string, d: string) => i18n.t(key, { ns: 'common', defaultValue: d });\nexport const a = tr('ok', 'Aceptar');`, 'a.ts');
    expect(arrow.uses).toEqual([]);
    expect(arrow.unresolved).toEqual([expect.stringContaining('a.ts:2: tr(…) hands its key to t')]);
    const template = scanSource(`function tr(k: string) { return i18next.t(\`rider:trip.\${k}\`); }\nexport const b = tr('count');`, 'b.ts');
    expect(template.unresolved).toEqual([expect.stringContaining('b.ts:2: tr(…)')]);
    // A key that comes from data is not a key the file writes: nothing to follow.
    const data = scanSource(`function Row({ labelKey }: P) { const { t } = useTranslation('rider'); return t(labelKey); }\nconst x = ROWS.map((r) => Row(r));`, 'c.tsx');
    expect(data.unresolved).toEqual([]);
  });

  it('looks up the other dotted strings in the namespaces of their file', () => {
    const source = `const LABELS = { a: 'trip.count', b: 'trip.typo', c: 'rider:trip.count' };
      export const event = 'style.load';
      export const prefix = 'trip.status_';
      function C() { const { t } = useTranslation('common'); return t(LABELS.a) + t('trip.read'); }`;
    const { strings } = scanSource(source, 'm.tsx', 'rider');
    // The key of a call is a use, not a string; a prefix completed at runtime is neither.
    expect(strings.map((s) => `${s.ns.join('/')}|${s.text}`)).toEqual([
      'common/rider|trip.count',
      'common/rider|trip.typo',
      'rider|rider:trip.count',
      'common/rider|style.load',
    ]);
    expect(checkStrings(strings, res)).toEqual([
      "m.tsx:1: 'trip.typo' starts with the trip section of rider but is in no locale file: add it in es, en and pt, or, if it is not a translation key, list it in notKeys",
    ]);
    // A key in es that a language lacks.
    const noPt: Resources = { ...res, pt: { ...res.pt, rider: {} } };
    expect(checkStrings(strings, noPt)).toEqual([
      "m.tsx:1: 'trip.count' is a key of rider and is missing in pt",
      "m.tsx:1: 'trip.typo' starts with the trip section of rider but is in no locale file: add it in es, en and pt, or, if it is not a translation key, list it in notKeys",
      "m.tsx:1: 'rider:trip.count' is a key of rider and is missing in pt",
    ]);
    expect(checkStrings(strings, noPt, { notKeys: ['trip.count', 'trip.typo', 'rider:trip.count'] })).toEqual([]);
    // A lib file has no hook: the app's own namespaces are looked up too.
    const lib = scanSource(`export const K = { a: 'trip.typo' };`, 'lib.ts').strings;
    expect(checkStrings(lib, res)).toEqual([]);
    expect(checkStrings(lib, res, { namespaces: ['rider'] })).toHaveLength(1);
  });

  it('flags a missing key, a plural without its forms, placeholders that differ and values not passed', () => {
    const uses = scanSource(
      `function C() {
        const { t } = useTranslation('rider');
        const { t: tc } = useTranslation('common');
        return [t('trip.count', { count: 2 }), t('trip.count'), t('a'), tc('hi', { name: 'Ana' }), tc('hi'), tc('ok', { ...rest })];
      }`,
      'x.tsx',
    ).uses;
    expect(checkUses(uses, res)).toEqual([
      'x.tsx:4: rider:trip.count is missing in es, en, pt',
      'x.tsx:4: rider:a is missing in pt',
      'x.tsx:4: common:hi takes {{name}} in es and {{nome}} in pt',
      'x.tsx:4: common:hi takes {{name}} in es and {{nome}} in pt',
      'x.tsx:4: common:hi needs {{name}}, which the call does not pass',
    ]);
  });

  it('wants each plural form of the language, or the bare key', () => {
    // i18next picks _many in es and pt for a million and does not fall back to _other.
    const forms = (lng: string, many: boolean) => ({
      rider: { n_one: `1 ${lng}`, ...(many ? { n_many: `{{count}} ${lng}` } : {}), n_other: `{{count}} ${lng}`, bare: '{{count}}', bare_one: '1' },
    });
    const uses = scanSource(
      `function C() { const { t } = useTranslation('rider'); return [t('n', { count }), t('bare', { count })]; }`,
      'x.tsx',
    ).uses;
    const without: Resources = { es: forms('es', false), en: forms('en', false), pt: forms('pt', false) };
    expect(checkUses(uses, without)).toEqual(['x.tsx:1: rider:n is missing in es (_many), pt (_many)']);
    const withMany: Resources = { es: forms('es', true), en: forms('en', false), pt: forms('pt', true) };
    expect(checkUses(uses, withMany)).toEqual([]);
  });

  it('wants every value but count in each plural form', () => {
    // A pt form that drops {{amount}} hides the amount for those numbers, though the union of the forms still has it.
    const savings = (lng: string, one: string) => ({ web: { save_one: one, save_many: `{{amount}} · {{count}} ${lng}`, save_other: `{{amount}} · {{count}} ${lng}` } });
    const uses = scanSource(`function C() { const { t } = useTranslation('web'); return t('save', { amount, count }); }`, 'x.tsx').uses;
    const ok: Resources = { es: savings('es', '{{amount}} · 1 asiento'), en: savings('en', '{{amount}} · 1 seat'), pt: savings('pt', '{{amount}} · 1 assento') };
    expect(checkUses(uses, ok)).toEqual([]);
    const dropped: Resources = { ...ok, pt: savings('pt', '{{count}} assento') };
    expect(checkUses(uses, dropped)).toEqual(['x.tsx:1: web:save pt_one lacks {{amount}}']);
  });

  it('flags a value the text never shows, but not the options i18next reads itself', () => {
    const same: Resources = Object.fromEntries(LANGUAGES.map((lng) => [lng, { common: { ok: 'OK', hi: 'Hola, {{name}}' } }]));
    const uses = scanSource(
      `function C() {
        const { t } = useTranslation('common');
        return [t('ok', { amount: 5, defaultValue: 'OK {{amount}}' }), t('hi', { name: 'Ana', count: 1, context: 'x', defaultValue: 'Hola', defaultValue_one: 'Hola' })];
      }`,
      'x.tsx',
    ).uses;
    expect(checkUses(uses, same)).toEqual(['x.tsx:3: common:ok passes {{amount}}, which its text never shows']);
  });

  it('flags a defaultValue written as a template', () => {
    const scan = scanSource("function C() { const { t } = useTranslation('rider'); return t('a', { defaultValue: `${n} viajes` }); }", 'x.tsx');
    expect(scan.templates).toEqual(['x.tsx:1: defaultValue is a ${} template']);
  });
});

describe('checkDefaults', () => {
  const res: Resources = {
    es: {
      common: { error_title: 'Error', retry: 'Reintentar' },
      rider: { trip: { count_one: '{{count}} viaje', count_many: '{{count}} viajes', count_other: '{{count}} viajes' } },
    },
    en: {},
    pt: {},
  };
  const uses = (source: string) => scanSource(source, 'x.tsx').uses;

  it('passes a default that is the Spanish of its key, the _other form for a plural', () => {
    const source = `function A() { const { t } = useTranslation('common');
      return t('retry', { defaultValue: 'Reintentar' }) + t('rider:trip.count', { count: n, defaultValue: '{{count}} viajes' }); }`;
    expect(checkDefaults(uses(source), res)).toEqual([]);
  });

  it('reports a default that says something else, a plural one against its _other form', () => {
    const source = `function A() { const { t } = useTranslation('common');
      return t('retry', { defaultValue: 'Intentar de nuevo' }) + t('rider:trip.count', { count: n, defaultValue: '{{count}} recorridos' }); }`;
    expect(checkDefaults(uses(source), res)).toEqual([
      'x.tsx:2: common:retry defaults to "Intentar de nuevo" but es says "Reintentar"',
      'x.tsx:2: rider:trip.count defaults to "{{count}} recorridos" but es says "{{count}} viajes"',
    ]);
  });

  it('leaves missing keys, defaults that are not a plain string and a default shared by a ?: of keys', () => {
    const source = `function A() { const { t } = useTranslation('common');
      return t('missing', { defaultValue: 'X' }) + t('retry', { defaultValue: label }) + t(ok ? 'retry' : 'error_title', { defaultValue: 'Otro' }); }`;
    expect(checkDefaults(uses(source), res)).toEqual([]);
  });
});
