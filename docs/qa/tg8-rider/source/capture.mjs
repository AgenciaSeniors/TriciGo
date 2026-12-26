// Opens the built screens in Chromium and takes their pictures. Usage:
//   node capture.mjs <dist> <out folder> [state,state…] [light,dark] [scale]
// LETTERS=2 is the phone's font size at 200 %. QUERY adds to the address of the page ("company=&payer=1").
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const require = createRequire(join(REPO, 'package.json'));
const { chromium } = require('playwright');

const [dist, out, states = 'pick,search,accepted,way,arrived,trip,destination,detail', themes = 'light,dark', scale = '1'] = process.argv.slice(2);
const FONT = join(REPO, 'node_modules/@expo-google-fonts');
const ICONS = join(REPO, 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts');
const FONTS = [
  ...['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map((w) => ['Inter', w.slice(0, 3), join(FONT, `inter/${w}/Inter_${w}.ttf`)]),
  ['Bricolage Grotesque', '700', join(FONT, 'bricolage-grotesque/700Bold/BricolageGrotesque_700Bold.ttf')],
  ['BricolageGrotesque_700Bold', '700', join(FONT, 'bricolage-grotesque/700Bold/BricolageGrotesque_700Bold.ttf')],
  ['Ionicons', 'normal', join(ICONS, 'Ionicons.ttf')],
];
const PAGE = `<!doctype html><html lang="es"><meta charset="utf-8"><link rel="stylesheet" href="/mapbox-gl.css"><style>
${FONTS.map(([family, weight], i) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(/font/${i})}`).join('\n')}
html,body{margin:0;height:100%;overflow:hidden}
*{font-family:Inter,sans-serif}
.mapboxgl-ctrl-bottom-left,.mapboxgl-ctrl-bottom-right{transform:scale(.7);transform-origin:bottom left}
.mapboxgl-ctrl-bottom-right{transform-origin:bottom right}
</style><body><div id="phone"></div><script>globalThis.__env={};globalThis.Buffer={from:(t)=>({toString:()=>btoa(unescape(encodeURIComponent(t))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')})}</script><script src="/mapbox-gl.js"></script><script src="/sheet.js"></script></body></html>`;
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf' };
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const font = /^\/font\/(\d+)$/.exec(pathname);
  const file = font ? FONTS[font[1]][2]
    : pathname.startsWith('/mapbox-gl') ? join(REPO, 'node_modules/mapbox-gl/dist', pathname)
      : join(resolve(dist), pathname);
  if (pathname === '/') { res.setHeader('content-type', 'text/html'); res.end(PAGE); return; }
  if (!existsSync(file)) { res.statusCode = 404; res.end(); return; }
  res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, done));
const base = `http://localhost:${server.address().port}`;

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  // A machine with another Chromium than Playwright's own names it here.
  executablePath: process.env.CHROMIUM || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const jobs = states.split(',').flatMap((state) => themes.split(',').map((theme) => ({ state, theme })));
let failed = 0;
async function worker() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { state, theme } = job;
    // The phone's theme too: the app follows it unless the person chose another one.
    const page = await browser.newPage({ viewport: { width: 360, height: 800 }, deviceScaleFactor: Number(scale), reducedMotion: 'reduce', colorScheme: theme });
    page.on('console', (m) => { if (m.type() === 'error') console.log(`[${state} ${theme}]`, m.text().slice(0, 300)); });
    page.on('pageerror', (e) => console.log(`[${state} ${theme}] page error`, String(e.stack ?? e).slice(0, 600)));
    // The map is the only thing the sheet asks the network for.
    await page.route((url) => !/^(localhost|api\.mapbox\.com)$/.test(url.hostname), (r) => r.fulfill({ status: 204 }));
    if (process.env.OFFLINE_STYLE) {
      await page.route('https://api.mapbox.com/styles/**', (r) => r.fulfill({ contentType: 'application/json', body: readFileSync(process.env.OFFLINE_STYLE, 'utf8') }));
    }
    await page.goto(`${base}/?state=${state}&theme=${theme}&letters=${process.env.LETTERS ?? 1}&${process.env.QUERY ?? ''}`);
    try {
      await page.waitForSelector('html[data-ready="yes"]', { state: 'attached', timeout: Number(process.env.WAIT ?? 40_000) });
    } catch { failed += 1; console.log(`[${state} ${theme}] did not settle`, JSON.stringify(await page.evaluate(() => window.__why?.()))); }
    await page.screenshot({ path: join(out, `${state}-${theme}.png`) });
    await page.close();
  }
}
await Promise.all([worker(), worker()]);
await browser.close();
server.close();
console.log(`${failed} did not settle`);
