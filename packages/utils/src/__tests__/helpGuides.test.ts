// ============================================================
// The help guides say what is on the screen (TG-32).
//
// docs/help has a guide per audience and topic, in Spanish, English and
// Portuguese. Read against the code on 2026-12-23, 681 labels of the English
// and Portuguese panel guides were translations the panel never shows (it is
// only in Spanish), and one guide told admins to look for a badge the panel
// had dropped five days earlier. Nothing failed, because nothing compared a
// guide with the apps. Here:
//
//   - **Bold** is the exact text of something on the screen, and nothing else.
//     It has to be a text the reader's apps still have, in the language of the
//     guide. Of a button with a price or a name, the part that never changes.
//     Panel guides quote the panel in Spanish in the three languages.
//   - The few texts that are not in the locale files (a page written only in
//     Spanish, a CSV column, the phone's own settings) are listed below with
//     the file they come from, and fail when they leave it.
//   - The three languages have the same headings, steps and links, and name
//     the same buttons in the same paragraph.
//   - A link reaches a guide of the same audience and language, or a page the
//     web still has. The one page of another company a guide links to is
//     listed with our screen that opens it.
//   - docs/help/README.md, the index, lists every guide with its title.
//
// When this fails because a button changed its text, change the guide. To
// write the index again after adding or renaming a guide:
//   pnpm --filter @tricigo/utils exec vitest run helpGuides -u
//
// The files each feature needs are checked by scripts/check-docs.mjs.
// ============================================================
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateHistoryCSV } from '../historyExport';
import { findVoseo } from './tuteo.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const HELP = 'docs/help';
const LANGUAGES = ['es', 'en', 'pt'] as const;
type Language = (typeof LANGUAGES)[number];

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

// ---------- What the reader has on the screen ----------

/** The locale files each audience reads: its app, and the web, where riders and drivers also have pages. */
const NAMESPACES: Record<string, string[]> = {
  // The fleet screens of the rider app are written in the driver namespace.
  pasajero: ['common', 'rider', 'web', 'driver'],
  conductor: ['common', 'driver', 'web'],
  panel: ['admin'],
};

const isPanel = (audience: string) => audience.startsWith('panel/');
const namespacesOf = (audience: string) => NAMESPACES[isPanel(audience) ? 'panel' : audience]!;

/** The panel, its e-mails and these web pages are written only in Spanish, inside the code. */
const IN_THE_CODE: Record<string, string> = {
  // Web pages
  'Elige tu provincia': 'apps/web/src/app/transporte/page.tsx',
  'Pedir un viaje': 'apps/web/src/app/transporte/[provincia]/page.tsx',
  'Pedir mi viaje': 'apps/web/src/app/transporte/aeropuerto-la-habana/page.tsx',
  'Pedir un viaje con TriciGo': 'apps/web/src/app/uber-cuba/page.tsx',
  'Dónde funcionamos': 'apps/web/src/components/CoverageNote.tsx',
  'Solicitar mi cuenta corporativa': 'apps/web/src/app/empresas/page.tsx',
  'Para conductores': 'apps/web/src/app/HomeClient.tsx',
  '¿Tienes moto, triciclo o auto?': 'apps/web/src/app/HomeClient.tsx',
  'Mira cómo empezar': 'apps/web/src/app/HomeClient.tsx',
  'Google Play': 'apps/web/src/components/ui/StoreButtons.tsx',
  'App Store': 'apps/web/src/components/ui/StoreButtons.tsx',
  Buscar: 'apps/web/src/app/blog/page.tsx',
  Anteriores: 'apps/web/src/app/blog/page.tsx',
  'Volver a recibirlo': 'apps/web/src/app/resumen-diario/baja/page.tsx',
  // The end of the marketing e-mails
  'Date de baja aquí': 'supabase/functions/_shared/email-templates/_layout.ts',
  // The daily digest, by e-mail
  'Dejar de recibir este resumen': 'supabase/functions/_shared/email-templates/team_daily_digest.ts',
  'Pendiente ahora': 'supabase/functions/_shared/email-templates/team_daily_digest.ts',
  'Altas con código': 'supabase/functions/_shared/email-templates/team_daily_digest.ts',
  'Primeros viajes': 'supabase/functions/_shared/email-templates/team_daily_digest.ts',
  'Usos de promociones': 'supabase/functions/_shared/email-templates/team_daily_digest.ts',
  'Dónde y cuándo se pidió': 'supabase/functions/_shared/email-templates/team_daily_digest.ts',
  // The name of the app on the phone
  'TriciGo Conductor': 'apps/driver/app.json',
  // The panel
  'La Nave': 'apps/admin/src/app/competitors/page.tsx',
  CINCO: 'apps/admin/src/app/competitors/page.tsx',
  Motivos: 'apps/admin/src/app/driver-cancellations/page.tsx',
  'Conductores que más cancelan': 'apps/admin/src/app/driver-cancellations/page.tsx',
  'Marcar revisada': 'apps/admin/src/app/driver-cancellations/page.tsx',
  'Quitar pausa': 'apps/admin/src/app/driver-cancellations/page.tsx',
  'Nueva promoción': 'apps/admin/src/app/promotions/page.tsx',
  'Destino del botón': 'apps/admin/src/app/announcements/page.tsx',
  'Notificar ahora': 'apps/admin/src/app/announcements/page.tsx',
  'Notificar al publicar': 'apps/admin/src/app/announcements/page.tsx',
  CERRADO: 'apps/admin/src/app/pois/page.tsx',
  EDITADO: 'apps/admin/src/app/pois/page.tsx',
  'Solo activos': 'apps/admin/src/app/pois/page.tsx',
  'Nuevo lugar': 'apps/admin/src/app/partners/page.tsx',
  'Radio (m)': 'apps/admin/src/app/partners/page.tsx',
  'Fin del acuerdo (opcional)': 'apps/admin/src/app/partners/page.tsx',
  'Lugar guardado.': 'apps/admin/src/app/partners/page.tsx',
  'Flota — conductores': 'apps/admin/src/app/businesses/[id]/page.tsx',
  'Pendiente revisión': 'apps/admin/src/components/FleetReview.tsx',
  'doc ✓': 'apps/admin/src/components/FleetReview.tsx',
  De: 'apps/admin/src/app/wallet/gifts/page.tsx',
  Para: 'apps/admin/src/app/wallet/gifts/page.tsx',
  Regalo: 'apps/admin/src/app/wallet/gifts/page.tsx',
  Reversión: 'apps/admin/src/app/wallet/gifts/page.tsx',
  Revertidos: 'apps/admin/src/app/wallet/gifts/page.tsx',
  'Volumen activo': 'apps/admin/src/app/wallet/gifts/page.tsx',
  'Enviar regalo': 'apps/admin/src/app/wallet/gifts/page.tsx',
  PDF: 'apps/admin/src/app/wallet/receipts/page.tsx',
  'Capa de conductores no disponible': 'apps/admin/src/app/live-map/page.tsx',
  'Ver viaje': 'apps/admin/src/app/live-map/page.tsx',
  'Códigos promo': 'apps/admin/src/app/code-performance/page.tsx',
  'Códigos de referido': 'apps/admin/src/app/code-performance/page.tsx',
  'Sin códigos promo': 'apps/admin/src/app/code-performance/page.tsx',
  'Sin referidos todavía': 'apps/admin/src/app/code-performance/page.tsx',
};

/** Texts of the phone, not ours: we cannot check them, only that the three guides use the same ones. */
const ON_THE_PHONE: Array<Record<Language, string>> = [
  { es: 'Otros permisos', en: 'Other permissions', pt: 'Outras permissões' },
  {
    es: 'Mostrar ventanas emergentes mientras se ejecuta en segundo plano',
    en: 'Display pop-up windows while running in the background',
    pt: 'Exibir janelas pop-up durante a execução em segundo plano',
  },
];

/** The columns of the ride history file. Both apps and the web export it in Spanish. */
const CSV_COLUMNS = generateHistoryCSV([], 'es').split(',');

/** Without what a sentence changes around a button: emoji and arrows at the ends, final marks, quote styles. */
const plain = (text: string) =>
  text
    .replace(/[\u200d\ufe0f]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}¿¡+(]+/u, '')
    .replace(/[^\p{L}\p{N}?!)%]+$/u, '')
    .trim();

function flatten(node: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (typeof node === 'string') out.set(path, node);
  else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) flatten(child, path ? `${path}.${key}` : key, out);
  }
  return out;
}

const locales = new Map<string, Map<string, string>>();
function locale(language: Language, namespace: string): Map<string, string> {
  const file = `packages/i18n/src/locales/${language}/${namespace}.json`;
  if (!locales.has(file)) locales.set(file, flatten(JSON.parse(read(file)), '', new Map()));
  return locales.get(file)!;
}

/**
 * The part of a text that is always the same: the whole text, or what comes before its first {{value}}.
 * "Solicitar {{service}} · {{price}}" is the button that starts with **Solicitar**.
 */
const fixedPart = (text: string) => plain(text.split('{{')[0]!);

/** Texts to their keys, for a reader and a language. */
const labelKeys = new Map<string, Map<string, string[]>>();
function keysOf(label: string, audience: string, language: Language): string[] {
  const texts = isPanel(audience) ? 'es' : language;
  const reader = `${namespacesOf(audience).join()} ${texts}`;
  let keys = labelKeys.get(reader);
  if (!keys) {
    keys = new Map();
    for (const namespace of namespacesOf(audience)) {
      for (const [key, text] of locale(texts, namespace)) {
        const label = fixedPart(text);
        if (label) keys.set(label, [...(keys.get(label) ?? []), `${namespace}:${key}`]);
      }
    }
    labelKeys.set(reader, keys);
  }
  return keys.get(plain(label)) ?? [];
}

/** The whole text of a string or of a JSX element, not a piece of a longer one: "De" is in any file. */
function writesText(source: string, label: string): boolean {
  const text = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|['"\`>}])\\s*${text}[ \\t]*→?[ \\t]*(?:$|['"\`<{])`, 'm').test(source.replace(/^\s*(?:\/\/|\*).*$/gm, ''));
}

const inTheCode = (label: string) => {
  const file = IN_THE_CODE[label];
  return file !== undefined && writesText(read(file), label);
};
const onThePhone = (label: string, language: Language) => ON_THE_PHONE.find((text) => text[language] === label);

// ---------- The guides ----------

interface Block {
  /** "##" for a heading, "1." or "-" for a list item, "p" for a paragraph. */
  kind: string;
  text: string;
  labels: string[];
  links: string[];
}

interface Guide {
  /** pasajero, conductor, panel/admin, panel/operador or panel/marketing. */
  audience: string;
  topic: string;
  name: string;
  language: Language;
  title: string;
  blocks: Block[];
}

/** The panel guides in English and Portuguese open with this line. */
const PANEL_NOTE: Partial<Record<Language, string>> = {
  en: 'The panel is only in Spanish. Buttons and sections appear here as you will see them.',
  pt: 'O painel está só em espanhol. Os botões e as seções aparecem aqui como você vai vê-los.',
};

const pathOf = (guide: Guide, language: Language = guide.language) =>
  `${guide.audience}/${guide.topic}/${guide.name}.${language}.md`;

function parse(path: string, source: string): Guide {
  const place = /^(.+)\/([^/]+)\/([^/]+)\.(es|en|pt)\.md$/.exec(path);
  const parts = /^---\n([\s\S]+?)\n---\n([\s\S]*)$/.exec(source);
  if (!place || !parts) throw new Error(`${path}: not a guide (<audience>/<topic>/<name>.<es|en|pt>.md with a JSON header)`);
  const blocks = parts[2]!
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((text) => ({
      kind: /^(#+|-|\d+\.)\s/.exec(text)?.[1]!.replace(/^\d+\.$/, '1.') ?? 'p',
      text,
      labels: [...text.matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1]!),
      links: [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]!),
    }));
  return {
    audience: place[1]!,
    topic: place[2]!,
    name: place[3]!,
    language: place[4] as Language,
    title: (JSON.parse(parts[1]!) as { title: string }).title,
    blocks,
  };
}

function guideFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return guideFiles(path);
    return entry.name.endsWith('.md') && entry.name !== 'README.md' ? [path] : [];
  });
}

const guides = new Map(
  guideFiles(HELP).map((file) => {
    const path = file.slice(HELP.length + 1);
    return [path, parse(path, read(file))] as const;
  }),
);
type Guides = ReadonlyMap<string, Guide>;

// ---------- The checks ----------

/** Bold text that is not on any screen of the reader. */
function unknownLabels(all: Guides): string[] {
  return [...all].flatMap(([path, guide]) =>
    guide.blocks.flatMap((block) =>
      block.labels
        .filter(
          (label) =>
            keysOf(label, guide.audience, guide.language).length === 0 &&
            !inTheCode(label) &&
            !CSV_COLUMNS.includes(label) &&
            !onThePhone(label, guide.language),
        )
        .map((label) => `${path}: **${label}** is not on the reader's screens`),
    ),
  );
}

/** The labels of a translated paragraph that do not translate one of the Spanish paragraph, or the other way round. */
function unpairedLabels(es: Guide, other: Guide, index: number): string[] {
  const same = (spanish: string, label: string) => {
    if (plain(spanish) === plain(label)) return true;
    if (isPanel(es.audience)) return false; // the panel is quoted in Spanish
    const phone = onThePhone(spanish, 'es');
    if (phone) return phone[other.language] === label;
    const keys = new Set(keysOf(spanish, es.audience, 'es'));
    return keysOf(label, es.audience, other.language).some((key) => keys.has(key));
  };
  const spanish = es.blocks[index]!.labels;
  const labels = other.blocks[index]!.labels;
  return [
    ...labels.filter((label) => !spanish.some((s) => same(s, label))).map((label) => `**${label}** is not in the Spanish paragraph`),
    ...spanish.filter((s) => !labels.some((label) => same(s, label))).map((s) => `**${s}** of the Spanish paragraph is missing`),
  ];
}

/** Guides without a language, and languages that do not follow the Spanish one. */
function differencesBetweenLanguages(all: Guides): string[] {
  const problems: string[] = [];
  for (const [path, guide] of all) {
    const es = all.get(pathOf(guide, 'es'));
    if (!es) {
      problems.push(`${path}: there is no Spanish guide`);
      continue;
    }
    if (guide === es) {
      for (const language of LANGUAGES) {
        if (!all.has(pathOf(guide, language))) problems.push(`${pathOf(guide, language)}: missing`);
      }
      continue;
    }
    const note = isPanel(guide.audience) ? PANEL_NOTE[guide.language] : undefined;
    const blocks = note ? guide.blocks.filter((block) => block.text !== note) : guide.blocks;
    if (note && guide.blocks[0]?.text !== note) problems.push(`${path}: does not open with "${note}"`);
    const shape = (list: Block[]) => list.map((block) => block.kind).join(' ');
    if (shape(blocks) !== shape(es.blocks)) {
      problems.push(`${path}: is "${shape(blocks)}" and the Spanish guide is "${shape(es.blocks)}"`);
      continue;
    }
    blocks.forEach((block, index) => {
      const place = `${path}, block ${index + 1}`;
      const expected = es.blocks[index]!.links.map((link) => link.replace(/\.es\.md$/, `.${guide.language}.md`));
      if (block.links.join() !== expected.join()) problems.push(`${place}: links to ${block.links.join() || 'nothing'}, not ${expected.join() || 'nothing'}`);
      for (const problem of unpairedLabels(es, { ...guide, blocks }, index)) problems.push(`${place}: ${problem}`);
    });
  }
  return problems;
}

/** apps/<app>/src/app has a page for this path. A [folder] takes any name. */
function hasPage(app: 'web' | 'admin', pathname: string): boolean {
  let dirs = [`apps/${app}/src/app`];
  for (const segment of pathname.split('/').filter(Boolean)) {
    dirs = dirs.flatMap((dir) =>
      readdirSync(join(ROOT, dir), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && (entry.name === segment || /^\[.+\]$/.test(entry.name)))
        .map((entry) => `${dir}/${entry.name}`),
    );
  }
  return dirs.some((dir) => existsSync(join(ROOT, dir, 'page.tsx')));
}

/** Pages that are not ours, and our screen that opens each one. */
const OUTSIDE_LINKS: Record<string, string> = {
  'https://support.apple.com/102571': 'apps/web/src/app/account/delete/page.tsx',
};

/** Links that reach nothing the reader can open. */
function brokenLinks(all: Guides): string[] {
  const problems: string[] = [];
  for (const [path, guide] of all) {
    for (const link of guide.blocks.flatMap((block) => block.links)) {
      const screen = OUTSIDE_LINKS[link];
      if (screen && readFileSync(join(ROOT, screen), 'utf8').includes(link)) continue;
      if (/^https?:/.test(link)) {
        const { protocol, host, pathname } = new URL(link);
        const app = host === 'tricigo.com' ? 'web' : host === 'admin.tricigo.com' ? 'admin' : null;
        if (protocol !== 'https:' || !app || !hasPage(app, pathname)) problems.push(`${path}: ${link} is not a page of the web or the panel`);
        continue;
      }
      const target = posix.join(posix.dirname(path), link);
      const reached = all.get(target);
      if (!reached) problems.push(`${path}: ${link} does not exist`);
      else if (reached.audience !== guide.audience || reached.language !== guide.language) {
        problems.push(`${path}: ${link} is for another reader`);
      } else if (reached === guide) problems.push(`${path}: links to itself`);
    }
  }
  return problems;
}

/** One title per guide, or the index has two lines nobody can tell apart. */
function repeatedTitles(all: Guides): string[] {
  const seen = new Map<string, string>();
  const problems: string[] = [];
  for (const [path, guide] of all) {
    const key = `${guide.audience} ${guide.language} ${guide.title.trim()}`;
    if (seen.has(key)) problems.push(`${path}: has the title of ${seen.get(key)}`);
    seen.set(key, path);
  }
  return problems;
}

/** A dash used as punctuation. In parentheses it is the dash the panel shows for a missing number. */
const dashes = (all: Guides) =>
  [...all].flatMap(([path, guide]) =>
    [guide.title, ...guide.blocks.map((block) => block.text.replace(/\*\*.+?\*\*/g, ''))]
      .filter((text) => /[—–]| - /.test(text.replace(/\(—\)/g, '')))
      .map((text) => `${path}: ${text}`),
  );

// ---------- The index ----------

const AUDIENCES: Record<string, string> = {
  pasajero: 'Pasajero (app y web)',
  conductor: 'Conductor',
  'panel/admin': 'Panel: administración',
  'panel/operador': 'Panel: operación',
  'panel/marketing': 'Panel: marketing',
};
const TOPICS: Record<string, string> = {
  inicio: 'Primeros pasos',
  viajes: 'Viajes',
  perfil: 'Lugares',
  saldo: 'Saldo y pagos',
  seguridad: 'Seguridad',
  ayuda: 'Ayuda',
  empresas: 'Empresas y flotas',
  cuenta: 'Cuenta',
  operacion: 'Operación',
  difusion: 'Comunicación',
  ajustes: 'Ajustes',
};

function index(all: Guides): string {
  const spanish = [...all.values()].filter((guide) => guide.language === 'es');
  const unnamed = spanish.filter((guide) => !AUDIENCES[guide.audience] || !TOPICS[guide.topic]);
  if (unnamed.length > 0) throw new Error(`Name these in AUDIENCES and TOPICS: ${unnamed.map((guide) => pathOf(guide)).join(', ')}`);
  const lines = [
    '# Guías de ayuda',
    '',
    'Una guía por tarea, para cada lector. El título abre la versión en español; al lado están la de inglés (en) y la de portugués (pt).',
    '',
    'Esta lista la escribe `pnpm --filter @tricigo/utils exec vitest run helpGuides -u`. No se edita a mano. Cómo se escribe una guía: [docs/features](../features/README.md).',
  ];
  for (const [audience, reader] of Object.entries(AUDIENCES)) {
    lines.push('', `## ${reader}`);
    for (const [topic, name] of Object.entries(TOPICS)) {
      const list = spanish
        .filter((guide) => guide.audience === audience && guide.topic === topic)
        .sort((a, b) => (a.title < b.title ? -1 : 1));
      if (list.length === 0) continue;
      lines.push('', `### ${name}`, '');
      for (const guide of list) {
        lines.push(`- [${guide.title}](${pathOf(guide)}) · [en](${pathOf(guide, 'en')}) · [pt](${pathOf(guide, 'pt')})`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

describe('the help guides', () => {
  it('are read', () => {
    expect(guides.size).toBeGreaterThan(450);
    expect([...guides.values()].flatMap((guide) => guide.blocks.flatMap((block) => block.labels)).length).toBeGreaterThan(4000);
  });

  it('put in bold only the exact text of something on the screen', () => {
    expect(unknownLabels(guides)).toEqual([]);
  });

  it('exist in es, en and pt with the same headings, steps, buttons and links', () => {
    expect(differencesBetweenLanguages(guides)).toEqual([]);
  });

  it('link only to guides and pages that exist', () => {
    expect(brokenLinks(guides)).toEqual([]);
  });

  it('are written in tú, without dashes as punctuation', () => {
    const voseo = [...guides].flatMap(([path, guide]) =>
      guide.language === 'es' ? findVoseo([guide.title, ...guide.blocks.map((block) => block.text)].join('\n')).map((word) => `${path}: ${word}`) : [],
    );
    expect(voseo).toEqual([]);
    expect(dashes(guides)).toEqual([]);
  });

  it('have an index with every title', async () => {
    expect(repeatedTitles(guides)).toEqual([]);
    await expect(index(guides)).toMatchFileSnapshot(join(ROOT, HELP, 'README.md'));
  });
});

describe('the texts written in the code', () => {
  const used = new Set([...guides.values()].flatMap((guide) => guide.blocks.flatMap((block) => block.labels)));

  it('are still in their file', () => {
    expect(Object.keys(IN_THE_CODE).filter((label) => !inTheCode(label))).toEqual([]);
  });

  it('are named by a guide, and are not in the locale files', () => {
    expect(Object.keys(IN_THE_CODE).filter((label) => !used.has(label))).toEqual([]);
    expect(ON_THE_PHONE.filter((text) => !LANGUAGES.every((language) => used.has(text[language])))).toEqual([]);
  });
});

// Each check has to fail with a guide that is wrong, or it checks nothing.
describe('the checks', () => {
  const guide = (path: string, body: string, title = path): [string, Guide] => [path, parse(path, `---\n${JSON.stringify({ title })}\n---\n\n${body}\n`)];
  const set = (...list: Array<[string, Guide]>): Guides => new Map(list);
  const texts = Object.fromEntries(LANGUAGES.map((language) => [language, locale(language, 'rider')]));
  const key = [...texts.es!.keys()].find(
    (name) => plain(texts.es!.get(name)!) !== plain(texts.en!.get(name)!) && /^[\p{L} ]{8,40}$/u.test(texts.es!.get(name)!) && /^[\p{L} ]{8,40}$/u.test(texts.en!.get(name)!),
  )!;
  const [es, en, pt] = LANGUAGES.map((language) => texts[language]!.get(key)!) as [string, string, string];

  it('find a button the app does not have', () => {
    expect(unknownLabels(set(guide('pasajero/viajes/a.es.md', `Toca **${es}** y **Botón que no existe**.`)))).toEqual([
      "pasajero/viajes/a.es.md: **Botón que no existe** is not on the reader's screens",
    ]);
  });

  it('find a button translated in a panel guide', () => {
    const admin = locale('en', 'admin');
    const [, translated] = [...admin].find(([name, text]) => /^[A-Za-z ]{8,30}$/.test(text) && plain(text) !== plain(locale('es', 'admin').get(name)!) && keysOf(text, 'panel/admin', 'en').length === 0)!;
    expect(unknownLabels(set(guide('panel/admin/cuenta/a.en.md', `Select **${translated}**.`)))).toHaveLength(1);
  });

  it('find a missing language, a missing step and a button of another paragraph', () => {
    const spanish = guide('pasajero/viajes/a.es.md', `1. Toca **${es}**.\n2. Espera.`);
    expect(differencesBetweenLanguages(set(spanish, guide('pasajero/viajes/a.en.md', `1. Tap **${en}**.\n2. Wait.`)))).toEqual(['pasajero/viajes/a.pt.md: missing']);
    expect(differencesBetweenLanguages(set(guide('pasajero/viajes/a.en.md', 'Wait.')))).toEqual(['pasajero/viajes/a.en.md: there is no Spanish guide']);
    const portuguese = guide('pasajero/viajes/a.pt.md', `1. Toque em **${pt}**.\n2. Espere.`);
    expect(differencesBetweenLanguages(set(spanish, guide('pasajero/viajes/a.en.md', `1. Tap **${en}**.`), portuguese))).toEqual([
      'pasajero/viajes/a.en.md: is "1." and the Spanish guide is "1. 1."',
    ]);
    expect(differencesBetweenLanguages(set(spanish, guide('pasajero/viajes/a.en.md', `1. Tap it.\n2. Wait for **${en}**.`), portuguese))).toEqual([
      `pasajero/viajes/a.en.md, block 1: **${es}** of the Spanish paragraph is missing`,
      `pasajero/viajes/a.en.md, block 2: **${en}** is not in the Spanish paragraph`,
    ]);
  });

  it('find a link to nothing, to another reader and to another site', () => {
    const links = (...urls: string[]) => urls.map((url) => `[texto](${url})`).join(' ');
    const all = set(
      guide('pasajero/viajes/a.es.md', links('b.es.md', 'https://tricigo.com/terms', '../saldo/no-existe.es.md', '../../conductor/viajes/c.es.md', 'https://tricigo.com/no-existe', 'https://example.com')),
      guide('pasajero/viajes/b.es.md', 'Texto.'),
      guide('conductor/viajes/c.es.md', 'Texto.'),
    );
    expect(brokenLinks(all)).toEqual([
      'pasajero/viajes/a.es.md: ../saldo/no-existe.es.md does not exist',
      'pasajero/viajes/a.es.md: ../../conductor/viajes/c.es.md is for another reader',
      'pasajero/viajes/a.es.md: https://tricigo.com/no-existe is not a page of the web or the panel',
      'pasajero/viajes/a.es.md: https://example.com is not a page of the web or the panel',
    ]);
  });

  it('find a repeated title and a dash used as punctuation', () => {
    expect(repeatedTitles(set(guide('pasajero/viajes/a.es.md', 'Uno.', 'Igual'), guide('pasajero/viajes/b.es.md', 'Dos.', 'Igual')))).toHaveLength(1);
    expect(dashes(set(guide('pasajero/viajes/a.es.md', 'Toca el botón — el grande.')))).toHaveLength(1);
    expect(dashes(set(guide('pasajero/viajes/a.es.md', 'Una raya (—) indica que falta el número.')))).toEqual([]);
  });
});
