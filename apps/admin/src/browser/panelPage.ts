// Builds the fixture once with the panel's own CSS and opens it in a real Chromium. Nothing leaves
// the machine: every request of the page is answered here.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import autoprefixer from 'autoprefixer';
import tailwindcss from 'tailwindcss';
import { build } from 'vite';
import { test } from 'vitest';
import tailwindConfig from '../../tailwind.config';

const ORIGIN = 'http://panel.test';
// With / on Windows too: with \ the same file came in twice, once through '@/' and once by its relative
// path, and the page read a panel role that nobody had set.
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url)).replaceAll('\\', '/');
const files = new Map<string, { body: string | Buffer; type: string }>();

async function buildFixture() {
  const result = await build({
    configFile: false,
    root: at('../..'),
    logLevel: 'error',
    // The panel's tsconfig leaves the JSX to Next.js.
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: {
      'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(ORIGIN),
      'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"sb_publishable_test"',
      'process.env.NODE_ENV': '"production"',
      'process.env': '{}',
    },
    resolve: {
      alias: [
        { find: '@/lib/useAdminUser', replacement: at('./stubs/useAdminUser.tsx') },
        { find: '@/', replacement: `${at('..')}` },
        { find: 'next/link', replacement: at('./stubs/link.tsx') },
        { find: 'next/navigation', replacement: at('./stubs/navigation.ts') },
        { find: 'next/server', replacement: at('./stubs/server.ts') },
      ],
      dedupe: ['react', 'react-dom'],
    },
    css: {
      postcss: {
        plugins: [
          tailwindcss({ ...tailwindConfig, content: [at('../**/*.{ts,tsx}')] }),
          autoprefixer(),
        ],
      },
    },
    build: { write: false, minify: false, cssCodeSplit: false, rollupOptions: { input: at('./fixture.tsx') } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  let entry = '';
  let css = '';
  for (const bundle of outputs) {
    if (!('output' in bundle)) continue;
    for (const file of bundle.output) {
      const isCode = file.type === 'chunk';
      if (isCode && file.isEntry) entry = file.fileName;
      if (!isCode && file.fileName.endsWith('.css')) css = file.fileName;
      files.set(`/${file.fileName}`, {
        body: isCode ? file.code : typeof file.source === 'string' ? file.source : Buffer.from(file.source),
        type: isCode ? 'text/javascript' : file.fileName.endsWith('.css') ? 'text/css' : 'application/octet-stream',
      });
    }
  }
  files.set('/', {
    type: 'text/html',
    body: `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/${css}"></head><body class="bg-surface-sunken text-ink antialiased"><div id="root"></div><script type="module" src="/${entry}"></script></body></html>`,
  });
}

/** The first Chromium this machine has: Playwright's own, the one of the cloud sessions, Chrome or Edge. */
async function launchBrowser(): Promise<Browser> {
  const own = chromium.executablePath();
  const executablePath = [own, '/opt/pw-browsers/chromium'].find((path) => path && existsSync(path));
  if (executablePath) return chromium.launch({ executablePath });
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    // Fails with its own message when there is no browser at all: a check that skips itself is not one.
    return chromium.launch({ channel: 'msedge' });
  }
}

type Answer = unknown | (() => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>);

const WAITING_RIDE = {
  ride_id: '00000000-0000-4000-8000-0000000000a1', code: 'BIENVENIDA-VERANO-2026-HABANA', waiting_since: '2026-12-23T12:00:00Z', wait_s: 840,
  help_requested_at: '2026-12-23T12:05:00Z', service_type: 'triciclo_basico', estimated_fare_cup: 1234567,
  pickup_address: 'Calle 23 e/ L y M, Vedado, Plaza de la Revolución, La Habana (frente al Hotel Habana Libre)',
  dropoff_address: 'Avenida de los Presidentes e/ 25 y 27, Vedado, Plaza de la Revolución, La Habana',
  pending_offers: 1240, is_test: true,
  owner_id: '00000000-0000-4000-8000-0000000000b1', owner_name: 'María de los Ángeles Fernández-Villaverde Rodríguez de la Caridad',
  owner_on_shift: true, owner_assigned_at: '2026-12-23T12:06:00Z', owner_opened_at: null,
};

/** As the server sends them to the operator of the fixture, whose own rides go first. */
export const waitingRides = (n: number) => Array.from({ length: n }, (_, i) => ({
  ...WAITING_RIDE,
  ride_id: `00000000-0000-4000-8000-0000000000a${i + 1}`,
  code: i === n - 1 ? WAITING_RIDE.code : `VIAJE-${i + 1}`,
  help_requested_at: i === n - 1 ? WAITING_RIDE.help_requested_at : null,
  ...(i < n - 1 && { owner_id: '00000000-0000-4000-8000-000000000001', owner_name: 'Yo' }),
}));

const service = (slug: string, name_es: string, prices: [number, number, number, number], is_active = true) => ({
  id: slug, slug, name_es, name_en: name_es, is_active, max_passengers: 4,
  base_fare_cup: prices[0], per_km_rate_cup: prices[1], per_minute_rate_cup: prices[2], min_fare_cup: prices[3],
});
/** The rows of Tipos de servicio and Zonas operativas, with the longest names and the largest prices. */
const SERVICES = [
  service('auto_confort', 'Auto Confort', [1234567, 24500, 9800, 29400]),
  service('bicicleta_envio', 'Bicicleta de mensajería', [464, 220, 0, 464]),
  service('moto_deportiva', 'Moto Deportiva', [500, 275, 0, 380], false),
  service('triciclo_basico', 'Triciclo Eléctrico', [1456, 295, 0, 1250]),
];
const ZONES = [
  { id: 'z1', name: 'Aeropuerto Internacional José Martí (terminales 1, 2 y 3)', type: 'operational', is_active: true },
  { id: 'z2', name: 'Playas del Este', type: 'restricted', is_active: false },
];

export const METRICS = {
  active_rides: 3, searching_rides: 1, total_rides_today: 40, open_incidents: 2, completed_today: 20, canceled_today: 4,
  online_with_signal: 12, commission_today: 1234567, drivers_to_review: 5, unfinished_signups: 824, pending_businesses: 1,
  open_tickets: 7, pending_poi_submissions: 3,
};

export interface OpenOptions {
  show?: string;
  width: number;
  height?: number;
  /** 2 = text at 200 %, as a browser with its text size at that value. */
  text?: number;
  theme?: 'light' | 'dark';
  role?: string;
  /** What the server answers, by function name. A function decides it on each call. */
  answers?: Record<string, Answer>;
  /** How many rows the server says a table has, for what only counts them. */
  counts?: Record<string, number>;
  /** Rides waiting for a driver in the red banner. The last one asked for help. */
  waiting?: number;
  /** The system's «reduce motion». On by default: nothing to wait for. */
  motion?: 'reduce' | 'no-preference';
}

async function openPanel(browser: Browser, options: OpenOptions): Promise<Page> {
  const { show = 'list', width, height = 740, text = 1, theme = 'light', role = 'super_admin', answers = {}, counts = {}, waiting = 0, motion = 'reduce' } = options;
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme: theme, locale: 'es', reducedMotion: motion, timezoneId: 'America/Havana',
  });
  await context.addCookies([{ name: 'tricigo_panel_role', value: role, url: ORIGIN }]);
  const data: Record<string, Answer> = {
    get_admin_dashboard_metrics: METRICS,
    ops_vehicles_to_review: 4,
    // A count: PostgREST answers it in a header.
    panel_ride_disputes: () => ({ body: [], headers: { 'Content-Range': '*/3' } }),
    admin_support_waiting_rides_v2: waitingRides(waiting),
    service_type_configs: SERVICES,
    zones: ZONES,
    ...answers,
  };
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    const file = files.get(url.pathname);
    if (file) return route.fulfill({ body: file.body, contentType: file.type });
    const name = url.pathname.split('/').pop()!;
    const answer = data[name];
    if (typeof answer === 'function') {
      const { status = 200, body, headers } = await (answer as () => Promise<{ status?: number; body: unknown; headers?: Record<string, string> }>)();
      return route.fulfill({ status, json: body, headers });
    }
    return route.fulfill({ json: answer ?? [], headers: name in counts ? { 'content-range': `*/${counts[name]}` } : {} });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
  await page.addInitScript(({ size, dark }) => {
    const apply = () => {
      if (size !== 1) document.documentElement.style.fontSize = `${size * 100}%`;
      if (dark) document.documentElement.classList.add('dark');
    };
    if (document.documentElement) apply();
    else document.addEventListener('readystatechange', apply, { once: true });
  }, { size: text, dark: theme === 'dark' });
  await page.goto(`${ORIGIN}/?show=${show}`);
  await page.locator('#main-content').waitFor({ timeout: 30_000 }).catch((error: Error) => {
    throw new Error(`the panel did not open: ${errors.join('\n') || error.message}`);
  });
  // The rides come after the page, late on a busy machine: a test that looked before them went over none.
  // Marketing has no banner.
  if (waiting > 0 && role !== 'marketing') await page.locator('[role="status"] ul').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(150);
  return page;
}

/** Text of the page that a person cannot get to: cut by a box that does not scroll, or past the edge of the screen. */
export function cutText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const cut = new Set<string>();
    const screen = document.documentElement.clientWidth;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const words = node.textContent?.trim();
      if (!el || !words || el.closest('script, style, option, .sr-only') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (line.width < 1) continue;
        let reachable = false;
        let out = line.right > screen + 1.5 || line.left < -1.5;
        for (let box: Element | null = el; box && box !== document.documentElement; box = box.parentElement) {
          const style = getComputedStyle(box);
          if (style.overflowX !== 'visible' && !(box === el && style.display === 'inline')) {
            if (/auto|scroll/.test(style.overflowX) && box.scrollWidth > box.clientWidth + 1) { reachable = true; break; }
            const edge = box.getBoundingClientRect();
            // «…» is a decision of the component; the whole text is one step away.
            if (style.textOverflow === 'ellipsis') { reachable = true; break; }
            if (line.right > edge.right + 1.5 || line.left < edge.left - 1.5) out = true;
          }
          if (style.position === 'fixed') break;
        }
        if (out && !reachable) cut.add(`${el.tagName.toLowerCase()} «${words.slice(0, 60)}» ${Math.round(line.left)}..${Math.round(line.right)}`);
      }
    }
    if (document.documentElement.scrollWidth > screen) cut.add(`the page scrolls sideways: ${document.documentElement.scrollWidth} > ${screen}`);
    return [...cut];
  });
}

/** Text in view with something else painted over it: a box that spills over its neighbour, for instance. */
export function coveredText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const covered = new Set<string>();
    const root = document.querySelector('[role="dialog"][aria-modal="true"]') ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const words = node.textContent?.trim();
      if (!el || !words || el.closest('script, style, option, .sr-only') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        const x = line.left + line.width / 2;
        const y = line.top + line.height / 2;
        let inView = line.width >= 1 && x > 0 && y > 0 && x < innerWidth && y < innerHeight;
        for (let box: Element | null = el; box && inView; box = box.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(box);
          if (overflowX === 'visible' && overflowY === 'visible') continue;
          const edge = box.getBoundingClientRect();
          // The box is cut at whole pixels: less than one from its edge, the point is of what is outside.
          inView = x > edge.left + 1 && x < edge.right - 1 && y > edge.top + 1 && y < edge.bottom - 1;
        }
        if (!inView) continue;
        const top = document.elementFromPoint(x, y);
        if (!top || top.contains(el) || el.contains(top)) continue;
        // What floats over the page does it on purpose, and so does a link drawn over its own row.
        let floats = false;
        for (let up: Element | null = top; up && !up.contains(el); up = up.parentElement) if (/fixed|sticky/.test(getComputedStyle(up).position)) floats = true;
        const link = top.closest('a, button, label');
        if (floats || (link && link.closest('li, tr, article')?.contains(el))) continue;
        covered.add(`${el.tagName.toLowerCase()} «${words.slice(0, 50)}» under ${top.tagName.toLowerCase()} «${(top.textContent ?? '').trim().slice(0, 30)}»`);
      }
    }
    return [...covered];
  });
}

/** Text out of its own box (the nearest one with a border or a colour), and a page that scrolls sideways. */
export function spilledText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const spilled = new Set<string>();
    const main = document.querySelector('main')!;
    if (main.scrollWidth > main.clientWidth + 1) spilled.add(`the page scrolls sideways: ${main.scrollWidth} > ${main.clientWidth}`);
    const isBox = (el: Element) => {
      const style = getComputedStyle(el);
      return style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' || (Number.parseFloat(style.borderTopWidth) > 0 && Number.parseFloat(style.borderLeftWidth) > 0);
    };
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const words = node.textContent?.trim();
      if (!el || !words || el.closest('script, style, option, .sr-only') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      let box: Element | null = el;
      let scrolls = false;
      while (box && box !== main && !isBox(box)) {
        if (/auto|scroll|hidden/.test(getComputedStyle(box).overflowX)) scrolls = true;
        box = box.parentElement;
      }
      if (!box || box === main || scrolls || getComputedStyle(box).overflowX !== 'visible') continue;
      const edge = box.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (line.width >= 1 && (line.right > edge.right + 1.5 || line.left < edge.left - 1.5 || line.bottom > edge.bottom + 3 || line.top < edge.top - 3)) {
          spilled.add(`${el.tagName.toLowerCase()} «${words.slice(0, 50)}»`);
        }
      }
    }
    return [...spilled];
  });
}

/** Words broken in two lines, as «Abier / to»: what a box squeezed under the width of its words does. */
export function brokenWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const broken = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const words = node.textContent ?? '';
      // An address has no other place to break than inside its words.
      if (!el || !words.trim() || words.includes('@') || el.closest('script, style, option, .sr-only') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      for (const word of words.matchAll(/\p{L}{4,}/gu)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const lines = new Set([...range.getClientRects()].filter((line) => line.width > 1).map((line) => Math.round(line.top)));
        if (lines.size > 1) broken.add(`${el.tagName.toLowerCase()} «${word[0]}» in «${words.trim().slice(0, 40)}»`);
      }
    }
    return [...broken];
  });
}

/** Controls whose box leaves the screen with no way to scroll to them. */
export function lostControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const lost: string[] = [];
    const root = document.querySelector('[role="dialog"][aria-modal="true"]') ?? document.body;
    const controls = [...root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')]
      .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('.sr-only') && !el.matches('.sr-only'));
    for (const el of controls) {
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      let scrolls = false;
      for (let up = el.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowX) && up.scrollWidth > up.clientWidth + 1) scrolls = true;
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? el.getAttribute('placeholder') ?? '').trim().slice(0, 50);
      if (!scrolls && (box.left < -1 || box.right > document.documentElement.clientWidth + 1)) lost.push(`${el.tagName.toLowerCase()} «${name}» ${Math.round(box.left)}..${Math.round(box.right)}`);
    }
    return lost;
  });
}

/** Controls of a phone that are smaller than a finger: under 44 px high, links inside a text aside. */
export function smallControls(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>('a[href], button, select, input:not([type="hidden"])')]
    .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('.sr-only') && getComputedStyle(el).display !== 'inline'
      // The whole card is this link's: it is drawn over it.
      && !el.matches('li [data-row-open]'))
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(({ box }) => box.height < 43.5)
    .map(({ el, box }) => `${el.tagName.toLowerCase()} «${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}» ${Math.round(box.width)}x${Math.round(box.height)}`));
}

/** What has the focus, as a person would name it. */
export function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return 'nothing';
    const label = el.getAttribute('aria-label') ?? (el as HTMLInputElement).labels?.[0]?.textContent ?? el.getAttribute('placeholder') ?? el.textContent ?? '';
    return label.trim().replace(/\s+/g, ' ').slice(0, 80) || el.id || el.tagName.toLowerCase();
  });
}

interface Fixtures {
  browser: Browser;
  open: (options: OpenOptions) => Promise<Page>;
}

/** `it` with an `open` that gives a page of the fixture, closed when the test ends. One browser per file. */
export const it = test.extend<Fixtures>({
  // The empty pattern is vitest's: it reads the fixtures a fixture needs from it.
  browser: [async ({}, give) => {
    await buildFixture();
    const browser = await launchBrowser();
    await give(browser);
    await browser.close();
  }, { scope: 'file' }],
  open: async ({ browser }, give) => {
    const contexts: BrowserContext[] = [];
    await give(async (options) => {
      const page = await openPanel(browser, options);
      contexts.push(page.context());
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});
