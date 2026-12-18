// Offline layout rehearsal. Run from the worktree root:
// node apps/admin/src/screens/__tests__/reportBars.browser.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const app = createRequire(path.join(root, 'apps/admin/package.json'));
const { chromium } = app('@playwright/test');
const { createElement } = app('react');
const { renderToStaticMarkup } = app('react-dom/server');
const ts = app('typescript');
const postcss = app('postcss');
const tailwind = app('tailwindcss');
const config = app(path.join(root, 'apps/admin/tailwind.config.ts')).default;
const source = await readFile(path.join(root, 'apps/admin/src/components/panel/ReportBars.tsx'), 'utf8');
// The merged starting point of this worktree, including TG-146's server pagination.
const baselineRevision = '9d787c1dd2941c5229cf7faed39b7ec39a2bf5dc';
const baseline = execFileSync('git', ['show', `${baselineRevision}:apps/admin/src/app/reports/page.tsx`], { cwd: root, encoding: 'utf8' });
assert.ok(baseline.includes('className="flex-1 group relative"'), 'baseline collapsed wrapper must still match');
const module = { exports: {} };
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
new Function('require', 'module', 'exports', compiled)(app, module, module.exports);
const { ReportBars } = module.exports;
const globalsPath = path.join(root, 'apps/admin/src/app/globals.css');
// Font downloads are unnecessary for bar geometry and forbidden in this offline rehearsal.
const globals = (await readFile(globalsPath, 'utf8')).replace(/^@import[^\n]*\n/gm, '');
const extraClasses = 'p-4 p-6 mb-6 bg-surface-elevated rounded-xl border border-line text-xl font-bold w-full';
const css = (await postcss([tailwind({ ...config, content: [{ raw: source + baseline + extraClasses, extension: 'tsx' }] })]).process(globals, { from: globalsPath })).css;
const dates = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'];
const plots = [
  { name: 'actual', label: 'Actual revenue', bars: [0, 5, 10].map((value, i) => ({ value, label: `2026-12-${13 + i}`, description: `Actual ${value} CUP` })) },
  { name: 'forecast', label: 'Future forecast', bars: [0, 5, 10, 5, 0, 10, 5].map((value, i) => ({ value, label: dates[i], description: `Forecast ${dates[i]}: ${value} CUP` })) },
  { name: 'hours', label: 'Requests by Havana hour', hours: true, bars: Array.from({ length: 24 }, (_, i) => ({ value: [0, 5, 10][i % 3], label: `${i}h`, description: `${i}:00 ${[0, 5, 10][i % 3]} requests` })) },
];
const baselinePlot = plot => `<div data-report-plot="${plot.name}" role="group" aria-label="${plot.label}"><div class="flex items-end gap-1 ${plot.hours ? 'h-32' : 'h-40'}">${plot.bars.map(bar => `<div class="flex-1 group relative" title="${bar.description}"><div data-report-bar data-value="${bar.value}" class="w-full rounded-t-sm bg-primary-500/80 transition-all" style="height:${Math.max(bar.value / 10 * 100, 2)}%"></div></div>`).join('')}</div></div>`;
const html = before => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><body class="p-4"><h1 class="text-xl font-bold mb-6">TG-141 report bar fixture</h1>${plots.map(plot => `<section class="bg-surface-elevated rounded-xl p-6 border border-line mb-6"><h2>${plot.label}</h2>${before ? baselinePlot(plot) : renderToStaticMarkup(createElement(ReportBars, plot))}</section>`).join('')}</body></html>`;
const out = '/tmp/tg141-report-bars';
await mkdir(out, { recursive: true });
await writeFile(path.join(out, 'before.html'), html(true));
await writeFile(path.join(out, 'after.html'), html(false));
const browser = await chromium.launch({ headless: true });
const measurements = [];
try {
  for (const width of [360, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 1100 } });
    await page.route('**/*', route => route.abort());
    for (const before of [true, false]) {
      await page.setContent(html(before));
      // Wait past Tailwind's transition duration before reading real browser geometry.
      await page.waitForTimeout(350);
      const result = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        plots: [...document.querySelectorAll('[data-report-plot]')].map(plot => ({
          name: plot.getAttribute('data-report-plot'),
          trackHeight: plot.firstElementChild.getBoundingClientRect().height,
          bars: [...plot.querySelectorAll('[data-report-bar]')].map(bar => ({
            value: Number(bar.getAttribute('data-value')),
            height: bar.getBoundingClientRect().height,
            wrapperHeight: bar.parentElement.getBoundingClientRect().height,
            label: bar.getAttribute('aria-label'),
          })),
        })),
      }));
      assert.equal(result.overflow, false, `viewport ${width} overflows`);
      for (const plot of result.plots) {
        const positive = plot.bars.filter(bar => bar.value > 0);
        if (before) {
          assert.ok(positive.every(bar => bar.height === 0), `${plot.name} must reproduce baseline collapse`);
        } else {
          const small = plot.bars.find(bar => bar.value === 5);
          const maximum = plot.bars.find(bar => bar.value === 10);
          assert.ok(positive.every(bar => bar.height > 0 && bar.height <= plot.trackHeight), `${plot.name} positive bar bounded`);
          assert.ok(small.height < maximum.height, `${plot.name} preserves relative height`);
          assert.ok(plot.bars.filter(bar => bar.value === 0).every(bar => bar.height === 0), `${plot.name} true zero stays empty`);
          assert.ok(plot.bars.every(bar => bar.wrapperHeight === plot.trackHeight), `${plot.name} wrappers fill track`);
        }
      }
      if (!before) {
        const forecast = result.plots.find(plot => plot.name === 'forecast');
        assert.equal(forecast.bars.length, 7);
        assert.deepEqual(forecast.bars.map(bar => bar.label.match(/2026-12-\d+/)[0]), dates);
      }
      measurements.push({ width, phase: before ? 'before' : 'after', ...result });
      await page.screenshot({ path: path.join(out, `${before ? 'before' : 'after'}-${width}.png`), fullPage: true });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
await writeFile(path.join(out, 'measurements.json'), JSON.stringify(measurements, null, 2));
console.log(JSON.stringify({ result: 'PASS', viewports: [360, 1280], phases: 2, plots: 3, artifacts: out, measurements }, null, 2));
