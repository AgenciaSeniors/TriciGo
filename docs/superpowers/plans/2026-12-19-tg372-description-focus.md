# TG-372 | Keyboard focus on ride report descriptions

## Goal and limits

When a rider tabs to the description on either report, the field should
show a visible keyboard focus indicator. The two pages use the same
inline reset. The global focus-visible rule provides an outline, but
ordinary selectors cannot override the inline value.

This PR is diagnostic. The route and service survey found access,
dispatch and money. Independent plan review is pending. Leave production
code, global CSS, API calls, uploads, authentication, eligibility, input
validation and form submission unchanged.

## Proposed change after independent plan review

1. Reproduce on both forms. Cover enabled forms and the disabled
   feature fallback. Use a local fake backend. Keep both labels tied to
   the textarea. Add the regression before changing the route files.
2. Remove only the inline outline reset on the description textarea of
   apps/web/src/app/rides/[id]/dispute/page.tsx and the corresponding
   element in apps/web/src/app/rides/[id]/lost-item/page.tsx. Reuse
   the existing global focus treatment. No new CSS or component.
3. Verify forward and reverse keyboard traversal, a normal blur,
   retained text after focus changes and no unintended submission.
   Check light and dark themes, zoom, forced colors, and visible
   contrast against adjacent colors. Keep pending the integrated run in
   Chrome, Firefox and Safari and on both mobile platforms.

## Reproduction on 82b4c71f

Use a disposable checkout. Append the following to
`apps/web/src/screens/__tests__/trackRide.screen.test.tsx` in that copy
only. This reuses the suite's intercepted reads and fake rider. It
enables the local form branches only in the test module. Run only the
probe with that override. Never commit it to the shared suite.

```tsx

import { writeFileSync } from 'node:fs';

vi.mock('@tricigo/api', async (original) => ({
  ...await original<typeof import('@tricigo/api')>(),
  useFeatureFlag: () => true,
}));

describe.each([
  ['dispute', DisputePage],
  ['lost-item', LostItemPage],
] as const)('TG-372 %s', (name, Page) => {
  it('allows the global focus indicator on the description', async () => {
    row = ride(COMPLETED);
    await renderScreen(Page);
    const id = name + '-description';
    await waitFor(() => expect(document.getElementById(id)).toBeTruthy());
    const field = document.getElementById(id) as HTMLTextAreaElement;
    expect(field.labels?.length).toBe(1);
    if (process.env.PROBE_DIR) {
      writeFileSync(process.env.PROBE_DIR + '/' + name + '.html', document.body.innerHTML);
    }
    expect(field.style.outline).not.toBe('none');
  });
});
```

From the disposable checkout root, use a temporary folder for the
synthetic HTML. Save the browser snippet below as focus.cjs in the
checkout root. Use the installed Playwright test package with its
Chromium browser, or provide the browser path in CHROMIUM.

```sh
export PROBE_DIR=$(mktemp -d)
(cd apps/web && pnpm exec vitest run trackRide.screen -t TG-372)
# Both expectations fail on the baseline. Continue with the captured HTML.
OUT="$PROBE_DIR" node focus.cjs
```

The captures use the real route markup rendered by the screen harness,
the global stylesheet and Chromium offline. A button at each boundary
keeps traversal inside the fixture when the form's submit action is
disabled. In the control only, remove the inline property from the
captured element in memory. No source edit or browser requests.

```js
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const css = fs.readFileSync('apps/web/src/app/globals.css', 'utf8');
const out = process.env.OUT || '.';
const read = e => {
  const s = getComputedStyle(e);
  return { keyboard:e.matches(':focus-visible'), outline:s.outlineStyle, width:s.outlineWidth,
    offset:s.outlineOffset, color:s.outlineColor, border:s.border, shadow:s.boxShadow,
    bg:s.backgroundColor, text:e.value, canvas:getComputedStyle(e.parentNode).backgroundColor };
};
(async () => {
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM });
  try {
    const page = await browser.newPage({ offline:true });
    const rows = [];
    for (const route of ['dispute','lost-item']) {
      const html = fs.readFileSync(process.env.PROBE_DIR + '/' + route + '.html','utf8');
      for (const theme of ['light','dark']) for (const w of [360,1280]) for (const size of [16,32]) {
        await page.setViewportSize({width:w, height:800});
        for (const control of [false,true]) {
          await page.setContent('<!doctype html><html data-theme="'+theme+'"><style>'+css+
            ':root {font-size:'+size+'px}</style><body><button>Before</button>'+html+'<button>After</button></body></html>');
          const input = page.locator('textarea');
          assert.equal(await input.count(),1);
          if (control) await input.evaluate(e=>e.style.removeProperty('outline'));
          const initial = await input.evaluate(read);
          await input.focus();
          await page.keyboard.press('Shift+Tab');
          assert.equal(await input.evaluate(e=>e===document.activeElement),false);
          await page.keyboard.press('Tab');
          const next = await input.evaluate(read);
          assert(next.keyboard);
          if (w===360 && size===16) {
            await input.evaluate(e=>e.scrollIntoView({block:'center'}));
            const box = await input.boundingBox();
            await page.screenshot({ clip:{ x:0, y:Math.max(0,box.y-42), width:w,height:box.height+60 },
              path:out+'/P-'+route+'-'+theme+'-'+(control?'control':'baseline')+'.png' });
          }
          await page.keyboard.type('sample text');
          await page.keyboard.press('Tab');
          const blur = await input.evaluate(read);
          assert(!blur.keyboard);
          await page.keyboard.press('Shift+Tab');
          const back = await input.evaluate(read);
          assert(back.keyboard && back.text==='sample text');
          assert.equal(blur.outline,initial.outline);
          rows.push({route,theme,w,size,control,initial,next,blur,back});
        }
      }
    }
    fs.writeFileSync(out+'/P-observed.json',JSON.stringify(rows,null,1));
    const failed = rows.filter(r=>!r.control && [r.next,r.back].every(s=>
      s.outline==='none' && s.shadow==='none' && s.border===r.initial.border && s.bg===r.initial.bg));
    const ok = rows.filter(r=>r.control && [r.next,r.back].every(s=>
      s.outline==='solid' && s.width==='2px' && s.offset==='2px'));
    console.log('No visible indicator',failed.length,'of 16 baseline, global indicator',ok.length,'of 16 controls');
    assert.equal(failed.length,16);
    assert.equal(ok.length,16);
  } finally { await browser.close(); }
})();
```

## Results

Both baseline prop checks failed. Each route had one associated
description label. Across both routes, two themes, 360 and 1280 CSS
pixels and 16 and 32 px root fonts, all 16 baseline cases received
keyboard focus without an outline, shadow, border or background change.
All 16 controls gained a solid 2px outline with a 2px offset in either
direction. The outline cleared on blur and the synthetic text remained
in the static DOM. These controls do not verify React state changes,
browser-specific overrides, live forms or a release.

The images show a focused field at 360 CSS pixels. The second column
is a browser experiment, not a shipped change.

| Original | Control |
|---|---|
| ![Dispute, light](tg372/P-dispute-light-baseline.png) | ![Dispute, light, control](tg372/P-dispute-light-control.png) |
| ![Dispute, dark](tg372/P-dispute-dark-baseline.png) | ![Dispute, dark, control](tg372/P-dispute-dark-control.png) |
| ![Lost item, light](tg372/P-lost-item-light-baseline.png) | ![Lost item, light, control](tg372/P-lost-item-light-control.png) |
| ![Lost item, dark](tg372/P-lost-item-dark-baseline.png) | ![Lost item, dark, control](tg372/P-lost-item-dark-control.png) |

Restore the original suite in the disposable copy before running
`pnpm --filter @tricigo/web exec vitest run trackRide.screen loginReturn.screen`.
Review the focused diff against the current routes again before implementing.
