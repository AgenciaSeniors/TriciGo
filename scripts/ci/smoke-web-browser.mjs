#!/usr/bin/env node
// Opens pages of the web or of the admin panel in Chromium, against the standalone server that
// `next build` left, and fails when one of them is broken in the browser. smoke-next.sh only asks
// for status codes, and a 'use client' page that crashes in the browser still answers 200.
//   node scripts/ci/smoke-web-browser.mjs [web|admin] [port]      (web on 3103, admin on 3104)
// A first argument that is a number is the port of the web. Run from the repository root after
// `next build` of the app and after `pnpm exec playwright install --with-deps --only-shell chromium`. @playwright/test is a pinned
// devDependency of the repository root and is loaded from the checkout in the current directory,
// so this file also works when .github/workflows/build.yml runs the copy it took from master (that
// keeps a PR from loosening the check it is judged by).
//
// A page fails when:
//   - the document does not answer 200, or the navigation times out;
//   - it shows an error boundary (global-error.tsx, book/error.tsx) or Next's client crash page;
//   - the browser logs a console error or an uncaught exception (pageerror), a failed request
//     included (Chromium logs a 4xx/5xx or a network failure as a console error);
//   - a streamed Suspense boundary stays hidden (<div hidden id="S:n">): its script never ran;
//   - it scrolls sideways in a 360 px wide window;
//   - its own check fails (the content it must show, visible, in webPages and adminPages), when the
//     network goes idle or after the final wait.
// The checks of the DOM (error boundary, hidden Suspense, sideways scrolling) run after the final
// wait, and the page's own check runs again then, without waiting: a page that breaks a moment
// after its content shows up, or loses that content, is caught.
// The browser talks to production Supabase with the public key, as tricigo.com does: it only reads.
// Images and fonts of other sites (tricigo.com, Supabase Storage, Google Fonts, which the panel
// imports) get a local answer: the build is under test, not those sites, and one that is slow or
// down for a moment made the gate fail. See routeExternalAssets. Local resources and scripts are
// never rerouted, so a missing local asset or a JavaScript error still fails.
// The panel is opened without a session (CI has no panel account), so it covers the public pages
// and the middleware sending a visitor to /login.
// On a failure it saves a screenshot and the page text under $RUNNER_TEMP/web-browser-smoke/<app>/.
// inspectPage, which runs the checks on one page, is exported for smoke-web-browser.test.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WIDTH = 360;
const NAV_TIMEOUT_MS = 45_000;
// A token that matches the share-link format (24 hex characters) and belongs to no ride.
const UNKNOWN_SHARE_TOKEN = '000000000000000000000000';
// A token that matches the team invitation format (64 hex characters) and belongs to no invitation.
const UNKNOWN_INVITATION_TOKEN = '0'.repeat(64);
const DEFAULT_PORTS = { web: 3103, admin: 3104 };
// The hosts of Google Fonts: the stylesheet and the font files.
const GOOGLE_FONTS_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
// A transparent 1×1 PNG: the local answer for an image of another site.
const PLACEHOLDER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
// Times /_next/image is asked for an image of another site while that site answers.
const OPTIMIZER_ATTEMPTS = 3;
// How long the direct check of an external image waits: the optimizer's own limit (7 s in Next 15).
const EXTERNAL_CHECK_MS = 7_000;

// ---------------------------------------------------------------------------------------------
// The checks every page goes through.
async function genericProblems(page, { suspenseTimeoutMs }) {
  const problems = [];

  // Streamed Suspense content arrives as <div hidden id="S:n"> and a script moves it into place.
  // One that stays hidden means that script never ran: the page shows its fallback forever.
  const hidden = await page
    .waitForFunction(() => document.querySelectorAll('div[hidden][id^="S:"]').length === 0, null, {
      timeout: suspenseTimeoutMs,
    })
    .then(() => 0)
    .catch(() => page.evaluate(() => document.querySelectorAll('div[hidden][id^="S:"]').length));
  if (hidden > 0) problems.push(`${hidden} streamed Suspense boundary(ies) still hidden (div[hidden][id^="S:"])`);

  const boundary = await page.evaluate(() => {
    const text = document.body?.innerText ?? '';
    const headings = [...document.querySelectorAll('h1, h2')].map((h) => h.textContent.trim());
    if (headings.includes('Algo salió mal') || text.includes('Ha ocurrido un error inesperado')) {
      return 'global-error.tsx ("Algo salió mal")';
    }
    if (headings.includes('Error al cargar la reserva')) return 'book/error.tsx ("Error al cargar la reserva")';
    // The panel's global-error.tsx: an "Error" heading over "Algo salió mal".
    if (headings.includes('Error') && text.includes('Algo salió mal')) {
      return 'the panel\'s global-error.tsx ("Error", "Algo salió mal")';
    }
    if (text.includes('Application error: a client-side exception has occurred')) return "Next's client crash page";
    return null;
  });
  if (boundary) problems.push(`shows the error boundary ${boundary}`);

  // Sideways scrolling at 360 px: try to scroll right and see whether the page moved. 'instant',
  // because the site sets `scroll-behavior: smooth` and a smooth scroll has not moved yet when
  // scrollX is read.
  const overflow = await page.evaluate(() => {
    const y = window.scrollY;
    window.scrollTo({ left: 1_000_000, top: y, behavior: 'instant' });
    const scrolled = window.scrollX;
    window.scrollTo({ left: 0, top: y, behavior: 'instant' });
    if (scrolled === 0) return null;
    const viewport = document.documentElement.clientWidth;
    const wide = [...document.body.querySelectorAll('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.right > viewport + 1;
    });
    // Report the innermost wide elements: their ancestors are wide only because of them.
    const innermost = wide.filter((el) => !wide.some((other) => other !== el && el.contains(other)));
    const describe = (el) => {
      const r = el.getBoundingClientRect();
      const classes = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
      const cls = classes.length ? `.${classes.slice(0, 3).join('.')}` : '';
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls}> right=${Math.round(r.right)}px "${text}"`;
    };
    return {
      scrolled,
      width: document.documentElement.scrollWidth,
      viewport,
      elements: innermost.slice(0, 5).map(describe),
    };
  });
  if (overflow) {
    problems.push(
      `scrolls sideways at ${overflow.viewport} px (content is ${overflow.width} px wide, ` +
        `scrolled ${overflow.scrolled} px)` +
        (overflow.elements.length ? `; widest: ${overflow.elements.join('; ')}` : ''),
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Images and fonts of other sites. An image or a font the browser asks another site for gets the
// placeholder or an empty font, and Google Fonts' stylesheet an empty one, without reaching the
// network. An image of another site that the local optimizer downloads (/_next/image?url=https://…,
// what next/image asks for) still goes through the optimizer, which a PR can break (remotePatterns,
// sharp): only when the image itself does not answer from here is the placeholder used, with a
// note in the log. Otherwise the optimizer is asked again, up to OPTIMIZER_ATTEMPTS times, and its
// last answer reaches the page. Everything else, Supabase included, goes out as it is.
async function routeExternalAssets(context, origin, note) {
  await context.route(
    (url) => url.origin !== origin || url.pathname === '/_next/image',
    async (route) => {
      try {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin === origin) return await optimizedExternalImage(route, url, origin, note);
        const type = request.resourceType();
        if (type === 'image') return await route.fulfill({ contentType: 'image/png', body: PLACEHOLDER_PNG });
        // A font is a CORS request: without the header the browser blocks the answer.
        if (type === 'font') {
          return await route.fulfill({ contentType: 'font/woff2', headers: { 'access-control-allow-origin': '*' }, body: '' });
        }
        if (GOOGLE_FONTS_HOSTS.has(url.hostname)) return await route.fulfill({ contentType: 'text/css', body: '' });
        return await route.continue();
      } catch {
        // The page closed, or the local server did not answer: the request goes out as it is, and a
        // failure is the browser's to report.
        await route.continue().catch(() => {});
      }
    },
  );
}

async function optimizedExternalImage(route, url, origin, note) {
  let external;
  try {
    external = new URL(url.searchParams.get('url') ?? '');
  } catch {
    return route.continue();
  }
  if (!/^https?:$/.test(external.protocol) || external.origin === origin) return route.continue();
  let response;
  for (let attempt = 1; ; attempt++) {
    response = await route.fetch();
    if (response.ok() || attempt === OPTIMIZER_ATTEMPTS) break;
    const down = await externalImageFails(external.href);
    if (down) {
      note(`${external.href} did not answer (${down}): ${url.pathname} answered with a placeholder`);
      return route.fulfill({ contentType: 'image/png', body: PLACEHOLDER_PNG });
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return route.fulfill({ response });
}

// Why `href` cannot be downloaded from here, or null when it answers 2xx.
async function externalImageFails(href) {
  try {
    const res = await fetch(href, { signal: AbortSignal.timeout(EXTERNAL_CHECK_MS) });
    await res.body?.cancel();
    return res.ok ? null : `status ${res.status}`;
  } catch (err) {
    return err.name === 'TimeoutError' ? `no answer in ${EXTERNAL_CHECK_MS / 1000} s` : err.message;
  }
}

// Opens `url` in a fresh 360 px window and returns what is wrong with it: a non-200 document,
// console errors, uncaught exceptions, the problems of `check` and those of genericProblems.
// `check(page, { settled })` runs twice: with settled false once the network went idle, when it may
// wait for what the page must show, and with settled true after the final wait, when it reads the
// page as it is. A problem only the second call finds is reported as "after the final wait: …".
// `shot` (a path without extension) saves a screenshot and the page text when there is a problem.
// `onNote` receives what is worth knowing but is not a problem (an external image replaced).
export async function inspectPage(
  browser,
  url,
  {
    check = async () => [],
    shot = null,
    suspenseTimeoutMs = 10_000,
    settleMs = 1000,
    onNote = (message) => console.log(`      note: ${message}`),
  } = {},
) {
  const context = await browser.newContext({ viewport: { width: WIDTH, height: 780 }, locale: 'es-ES' });
  const origin = new URL(url).origin;
  await routeExternalAssets(context, origin, onNote);
  const page = await context.newPage();
  const problems = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const loc = msg.location();
    const where = loc?.url ? ` (${loc.url.replace(origin, '')}${loc.lineNumber ? `:${loc.lineNumber}` : ''})` : '';
    problems.push(`console error: ${msg.text().slice(0, 500)}${where}`);
  });
  page.on('pageerror', (err) => {
    problems.push(`uncaught exception: ${(err.stack || err.message).split('\n').slice(0, 4).join(' | ').slice(0, 600)}`);
  });

  try {
    const response = await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    const status = response?.status();
    if (status !== 200) problems.push(`the document answered ${status}, expected 200`);
    // Let client code fetch and render. Pages that keep polling never go idle: that is fine.
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    const firstProblems = await check(page, { settled: false });
    problems.push(...firstProblems);
    // Errors that client effects log a moment after the content shows up, and what they do to the
    // page in that moment (a crash into the error boundary, a box too wide, a boundary left
    // hidden, the content gone): the checks of the DOM run after this wait, not before it.
    await page.waitForTimeout(settleMs);
    problems.push(...(await genericProblems(page, { suspenseTimeoutMs })));
    // The page's own check again, last: what the page showed must still be there.
    for (const problem of await check(page, { settled: true })) {
      if (!firstProblems.includes(problem)) problems.push(`after the final wait: ${problem}`);
    }
  } catch (err) {
    problems.push(`could not open or check the page: ${err.message.split('\n')[0]}`);
  }

  if (problems.length && shot) {
    await page.screenshot({ path: `${shot}.png`, fullPage: true }).catch(() => {});
    const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
    fs.writeFileSync(`${shot}.txt`, `${page.url()}\n\n${text}`);
  }
  await context.close();
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The pages. `check(page, phase)` returns the problems it finds, and may leave in `found` what a
// later page opens (the first blog post, a province). inspectPage calls it twice (see there): every
// wait for content goes through shown(), visibleHref() and atPath(), which only wait on the first
// call, so the call after the final wait sees content that is gone. Content a page must show counts
// only when it is visible: an element that is in the DOM but hidden is not shown. This file runs
// from master, so a check must not depend on copy that a PR can change: texts come from the
// Spanish locale of the checkout, and headings are only required to be there.

// Whether one of the elements `locator` matches is visible, any of them: a hidden copy before it in
// the DOM does not hide it, and one that is in the DOM but hidden does not count. On the first call
// waits up to `timeout` for it, after the final wait (settled) only looks. Waiting again there
// would let content that left and came back pass, and would keep a broken page open for up to
// 20 s more.
async function shown(locator, timeout, { settled = false } = {}) {
  const target = locator.filter({ visible: true }).first();
  if (settled) return target.isVisible().catch(() => false);
  return target.waitFor({ state: 'visible', timeout }).then(
    () => true,
    () => false,
  );
}

// The href that `pick` chooses among those of the visible links `selector` matches, or null,
// waiting for one the same way as shown(). A link that is in the DOM but hidden does not count.
async function visibleHref(page, selector, pick, timeout, { settled = false } = {}) {
  const links = page.locator(selector).filter({ visible: true });
  const deadline = Date.now() + timeout;
  for (;;) {
    const hrefs = await links.evaluateAll((els) => els.map((a) => a.getAttribute('href') ?? '')).catch(() => []);
    const href = pick(hrefs) ?? null;
    if (href || settled || Date.now() >= deadline) return href;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

// Whether the page is at `pathname`, waiting for it the same way as shown().
async function atPath(page, pathname, timeout, { settled = false } = {}) {
  if (settled) return new URL(page.url()).pathname === pathname;
  return page.waitForURL((url) => url.pathname === pathname, { timeout }).then(
    () => true,
    () => false,
  );
}

export function webPages(webText) {
  const found = {};

  async function visibleHeading(page, phase) {
    const heading = page.locator('h1').filter({ visible: true }).first();
    try {
      if (!(await shown(heading, 10_000, phase))) return null;
      return (await heading.innerText({ timeout: 1_000 })).trim() || null;
    } catch {
      return null;
    }
  }
  const hasHeading = async (page, phase) => ((await visibleHeading(page, phase)) ? [] : ['no visible <h1>']);

  async function notFoundPage(page) {
    return page.evaluate(() => {
      const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '';
      return /noindex/i.test(robots) && /could not be found|no encontrad/i.test(document.body?.innerText ?? '');
    });
  }

  return [
    { path: '/', check: hasHeading },
    {
      path: '/blog',
      async check(page, phase) {
        const problems = await hasHeading(page, phase);
        const href = await visibleHref(
          page,
          'main a[href^="/blog/"]',
          (hrefs) => hrefs.find((h) => /^\/blog\/[^/?#]+$/.test(h)),
          10_000,
          phase,
        );
        if (href) found.post = href;
        else problems.push('lists no post (/blog/<slug> link): the blog query returned nothing, or Supabase did not answer');
        return problems;
      },
    },
    {
      path: () => found.post,
      label: 'first blog post',
      async check(page, phase) {
        if (await notFoundPage(page)) return ['shows the not-found page'];
        return hasHeading(page, phase);
      },
    },
    {
      path: '/transporte',
      async check(page, phase) {
        const province = await visibleHref(
          page,
          'main a[href^="/transporte/"]',
          (hrefs) => {
            const provinces = hrefs.filter(
              (h) => /^\/transporte\/[a-z0-9-]+$/.test(h) && h !== '/transporte/aeropuerto-la-habana',
            );
            return provinces.includes('/transporte/la-habana') ? '/transporte/la-habana' : provinces[0];
          },
          10_000,
          phase,
        );
        if (province) found.province = province;
        return province ? [] : ['lists no province (/transporte/<slug> link)'];
      },
    },
    {
      path: () => found.province,
      label: 'province page',
      async check(page, phase) {
        if (await notFoundPage(page)) return ['shows the not-found page'];
        return hasHeading(page, phase);
      },
    },
    { path: '/recargar', check: hasHeading },
    {
      // Without a session the page sends the visitor to /login.
      path: '/book',
      async check(page, phase) {
        if (!(await atPath(page, '/login', 20_000, phase))) {
          return [`did not send a visitor without a session to /login (now at ${new URL(page.url()).pathname})`];
        }
        if (!(await shown(page.locator('input[type="tel"]'), 10_000, phase))) {
          return ['/login shows no phone field'];
        }
        return [];
      },
    },
    {
      // Without a session the page asks the visitor to sign in.
      path: '/support',
      async check(page, phase) {
        const prompt = webText('support.login_prompt');
        const link = page
          .locator('a[href^="/login?return=/support"]')
          .filter({ hasText: webText('support.login_link') });
        const prompted = await shown(page.getByText(prompt, { exact: true }), 15_000, phase);
        if (prompted && (await shown(link, 5_000, phase))) return [];
        return [`does not show "${prompt}" with a link to /login`];
      },
    },
    {
      // A share link nobody has: the page must say the link is not valid. "Error al cargar el viaje"
      // means the lookup itself failed.
      path: `/track/share/${UNKNOWN_SHARE_TOKEN}`,
      async check(page, phase) {
        const invalid = webText('track.invalid_link');
        const loadError = webText('track.error_loading');
        if (await shown(page.getByText(invalid, { exact: true }), 15_000, phase)) return [];
        const failedLookup = await shown(page.getByText(loadError, { exact: true }), 0, { settled: true });
        return [failedLookup ? `shows "${loadError}": the share-link lookup failed` : `does not show "${invalid}"`];
      },
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The panel's pages, opened without a session: the public ones, and two protected ones the
// middleware must send to /login with the page in `redirect`. Texts come from the Spanish admin
// locale of the checkout.
export function adminPages(adminText) {
  async function landsOnLogin(page, from, phase) {
    if (!(await atPath(page, '/login', 20_000, phase))) {
      return [`did not send a visitor without a session to /login (now at ${new URL(page.url()).pathname})`];
    }
    const problems = [];
    if (from !== null) {
      const redirect = new URL(page.url()).searchParams.get('redirect');
      if (redirect !== from) problems.push(`/login has redirect=${redirect}, expected ${from}`);
    }
    const button = page.locator('button[type="submit"]').filter({ hasText: adminText('login.login_button') });
    const form =
      (await shown(page.locator('input[type="email"]'), 10_000, phase)) &&
      (await shown(page.locator('input[type="password"]'), 5_000, phase)) &&
      (await shown(button, 5_000, phase));
    if (!form) problems.push('/login does not show the e-mail and password fields and its button');
    return problems;
  }

  async function showsText(page, key, phase, timeout = 15_000) {
    const text = adminText(key);
    return (await shown(page.getByText(text, { exact: true }), timeout, phase)) ? [] : [`does not show "${text}"`];
  }

  return [
    { path: '/login', check: (page, phase) => landsOnLogin(page, null, phase) },
    { path: '/', check: (page, phase) => landsOnLogin(page, '/', phase) },
    { path: '/drivers', check: (page, phase) => landsOnLogin(page, '/drivers', phase) },
    {
      path: '/forgot-password',
      async check(page, phase) {
        const problems = await showsText(page, 'forgot_password.title', phase);
        if (!(await shown(page.locator('input[type="email"]'), 5_000, phase))) problems.push('shows no e-mail field');
        return problems;
      },
    },
    {
      // An invitation nobody has: the page asks Supabase and must say it does not exist.
      // "No pudimos cargar la invitación" means the lookup itself failed.
      path: `/invitacion/${UNKNOWN_INVITATION_TOKEN}`,
      async check(page, phase) {
        const problems = await showsText(page, 'invitation.not_found', phase);
        const loadError = page.getByText(adminText('invitation.load_error'), { exact: true });
        if (problems.length && (await shown(loadError, 0, { settled: true }))) {
          return [`shows "${adminText('invitation.load_error')}": the invitation lookup failed`];
        }
        return problems;
      },
    },
    { path: '/sin-acceso', check: (page, phase) => showsText(page, 'no_access.title', phase) },
  ];
}

// ---------------------------------------------------------------------------------------------
// The standalone server. In CI it is at apps/<app>/.next/standalone/apps/<app>/server.js; a
// checkout nested inside another one with its own lockfile (a worktree) puts it deeper.
export function findServers(dir, app, found = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findServers(full, app, found);
    else if (entry.name === 'server.js' && full.endsWith(path.join('apps', app, 'server.js'))) found.push(full);
  }
  return found;
}

async function answers(url, ms) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'manual' });
    return true;
  } catch {
    return false;
  }
}

// [web|admin] [port] -> { app, port }, or { error }. A first argument that is a number is the
// port of the web.
export function parseArgs(args) {
  let [first, second] = args;
  let app = 'web';
  if (first === 'web' || first === 'admin') {
    app = first;
  } else if (first !== undefined && /^\d+$/.test(first) && second === undefined) {
    second = first;
  } else if (first !== undefined) {
    return { error: `expected web or admin, got '${first}'` };
  }
  const port = second === undefined ? DEFAULT_PORTS[app] : Number(second);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return { error: `expected a port between 1024 and 65535, got '${second}'` };
  }
  return { app, port };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.log(`::error::usage: smoke-web-browser.mjs [web|admin] [port]: ${parsed.error}`);
    return 1;
  }
  const { app, port } = parsed;
  const base = `http://127.0.0.1:${port}`;
  const outDir = path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'web-browser-smoke', app);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  // Playwright and the texts, from the checkout (this file may run from $RUNNER_TEMP).
  let chromium;
  try {
    ({ chromium } = createRequire(path.join(process.cwd(), 'package.json'))('@playwright/test'));
  } catch (err) {
    console.log(
      `::error::@playwright/test is not installed in ${process.cwd()}: run pnpm install --frozen-lockfile ` +
        `from the repository root. ${err.message}`,
    );
    return 1;
  }
  const locale = JSON.parse(fs.readFileSync(path.join('packages', 'i18n', 'src', 'locales', 'es', `${app}.json`), 'utf8'));
  const text = (key) => {
    const value = key.split('.').reduce((node, part) => node?.[part], locale);
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${app}.json has no text for ${key}`);
    return value.trim();
  };

  const src = path.join('apps', app);
  const standalone = path.join(src, '.next', 'standalone');
  const servers = findServers(standalone, app);
  if (servers.length !== 1) {
    console.log(
      `::error::expected one standalone server for ${app} under ${standalone}, found ${servers.length}: ` +
        'the build did not produce it.',
    );
    return 1;
  }
  const serverDir = path.dirname(servers[0]);
  // The deploy copies the static files and public/ next to server.js the same way.
  fs.cpSync(path.join(src, '.next', 'static'), path.join(serverDir, '.next', 'static'), { recursive: true });
  if (fs.existsSync(path.join(src, 'public'))) {
    fs.cpSync(path.join(src, 'public'), path.join(serverDir, 'public'), { recursive: true });
  }

  // Something already answering on the port would answer for this build.
  if (await answers(`${base}/`, 2000)) {
    console.log(`::error::port ${port} already answers before the ${app} server starts.`);
    return 1;
  }

  const logPath = path.join(outDir, `${app}-server.log`);
  const logFd = fs.openSync(logPath, 'w');
  const server = spawn(process.execPath, [servers[0]], {
    env: { ...process.env, PORT: String(port), HOSTNAME: '127.0.0.1', NODE_ENV: 'production' },
    stdio: ['ignore', logFd, logFd],
  });
  let serverExited = false;
  server.on('exit', () => {
    serverExited = true;
  });
  const stopServer = () => {
    if (!serverExited) server.kill();
  };
  process.on('exit', stopServer);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      stopServer();
      process.exit(1);
    });
  }
  const printServerLog = () => {
    const lines = fs.readFileSync(logPath, 'utf8').trimEnd().split('\n');
    console.log(`--- ${app} server log (last 60 lines) ---`);
    console.log(lines.slice(-60).join('\n'));
  };

  let up = false;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && !serverExited) {
    if (await answers(`${base}/`, 5000)) {
      up = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!up) {
    console.log(`::error::the ${app} server did not answer on port ${port} within 60 s, or it exited.`);
    printServerLog();
    return 1;
  }

  let failed = false;
  const browser = await chromium.launch();
  try {
    for (const spec of app === 'web' ? webPages(text) : adminPages(text)) {
      const target = typeof spec.path === 'function' ? spec.path() : spec.path;
      const name = spec.label ? `${spec.label} (${target ?? 'none'})` : target;
      const started = Date.now();
      const problems = target
        ? await inspectPage(browser, base + target, {
            check: spec.check,
            shot: path.join(outDir, target.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home'),
          })
        : ['skipped: the page that lists it failed'];
      if (problems.length === 0) {
        console.log(`ok    ${app} ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
        continue;
      }
      failed = true;
      console.log(`::error::${app} ${name}: ${problems[0]}`);
      for (const problem of problems.slice(1)) console.log(`      ${problem}`);
    }
  } finally {
    await browser.close();
  }

  if (serverExited) {
    console.log(`::error::the ${app} server exited while the pages were being checked.`);
    failed = true;
  }
  if (failed) {
    printServerLog();
    console.log(`Screenshots and page text: ${outDir}`);
  }
  stopServer();
  return failed ? 1 : 0;
}

// Run only when executed, not when the test imports inspectPage. Real paths, so a symlinked
// directory (/tmp on macOS) does not turn the run into a silent no-op.
const entry = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : null;
if (entry && entry === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exit(await main());
}
