# Step label contrast on rider search and driver registration

## Scope and acceptance

Measure each caption against the surface the route paints. Require at least
4.5:1 for current, completed and future labels. Preserve the active indicator,
accessibility state, line wrapping, font scaling, step order and behavior.
No account, registration, ride, palette or app changes in this proposal.

## Verification commands for the reviewer

Run the following from the repository root. This reads the preset and checks
the source assumptions behind the calculation. A failing contrast assertion
is expected on the baseline.

~~~sh
node <<'JS'
const { readFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const palette = require('./packages/theme/tailwind-preset.js').theme.extend.colors
const read = path => readFileSync(path, 'utf8')
const step = read('packages/ui/src/StatusStepper.tsx')
const text = read('packages/ui/src/Text.tsx')
const screen = read('packages/ui/src/Screen.tsx')
const rider = read('apps/client/app/(tabs)/index.tsx')
assert.match(rider, /<Screen bg="cuban"[^>]*>[\s\S]*?<SearchingView/)
assert.match(rider, /<StatusStepper\s+steps=\{searchSteps\}\s+currentStep="searching"\s+className=/)
assert.match(screen, /cuban: 'bg-cuban-paper dark:bg-cuban-dark-paper'/)
assert.match(step, /variant = 'light'/)
assert.match(step, /textColor = isDark \? 'inverse' : 'secondary'/)
assert.match(step, /activeTextColor = isDark \? 'inverse' : 'accent'/)
assert.match(step, /variant="caption"[\s\S]*?color=\{isCurrent \? activeTextColor : textColor\}/)
assert.match(text, /caption: 'text-xs font-medium'/)
assert.match(text, /accent: 'text-primary-500'/)
assert.match(text, /secondary: 'text-neutral-600 dark:text-neutral-400'/)
assert.match(read('apps/driver/src/stores/theme.store.ts'), /setMode\('light'\)/)
const navy = screen.match(/dark: 'bg-\[(#[0-9a-f]+)\]'/i)[1]
for (const key of ['documents', 'review']) {
  const route = read('apps/driver/app/onboarding/' + key + '.tsx')
  assert.match(route, /<Screen [^>]*bg="dark"[^>]*>\s*<View [^>]*>\s*<StatusStepper/)
  assert.ok(route.includes('currentStep="' + key + '" className="mb-6" />'))
}
function luminance(hex) {
  const [r, g, b] = hex.slice(1).match(/../g).map(s => parseInt(s, 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}
let failures = 0
for (const [surface, bg, inactive] of [
  ['search light', palette.cuban.paper, palette.neutral[600]],
  ['search dark', palette['cuban-dark'].paper, palette.neutral[400]],
  ['driver documents', navy, palette.neutral[600]],
  ['driver review', navy, palette.neutral[600]],
]) {
  for (const [state, fg] of [['current', palette.primary[500]], ['other', inactive]]) {
    const [a, b] = [fg, bg].map(luminance).sort((x, y) => x - y)
    const ratio = (b + 0.05) / (a + 0.05)
    console.log(surface, state, fg, bg, ratio.toFixed(2))
    if (ratio < 4.5) failures++
  }
}
assert.equal(failures, 0, 'surface and label combinations below AA')
JS
~~~

At f60c0ff7 the current search caption fails on light paper. The other
captions fail on two driver screens. Each row below covers a distinct
combination of surface and caption state, regardless of locale.

| Screen | Current | Other | Current after proposal | Other after proposal |
| --- | ---: | ---: | ---: | ---: |
| Search on light paper | 3.23 | 7.58 | 5.39 | 7.58 |
| Search on dark paper | 5.79 | 7.63 | 5.79 | 7.63 |
| Driver documents | 5.79 | 2.47 | 19.27 | 19.27 |
| Driver review | 5.79 | 2.47 | 19.27 | 19.27 |

To reproduce the estimate, replace the pair of foregrounds in the inner
loop with the following candidates. These are calculated ratios only.

~~~js
const driver = surface.startsWith('driver')
const active = surface.endsWith('light') ? palette.primary[700] : palette.primary[500]
const pairs = [['current', driver ? '#ffffff' : active], ['other', driver ? '#ffffff' : inactive]]
~~~

Use the existing suites as a control. They cover selection, wrapping and
text tokens. They do not exercise the actual driver surface/variant mismatch.

~~~sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 statusStepper textTokenContrast)
~~~

## Proposed corrections after independent review

1. Add failing tests that observe the resolved label color against each
   screen background. Test the driver routes with the app's forced light
   scheme. Rendering the dark variant directly would miss this defect.
2. On the driver, pass the existing dark variant to StatusStepper in
   apps/driver/app/onboarding/documents.tsx and review.tsx, as personal-info
   and vehicle-info already do. Both screens deliberately set a dark
   background. The inverse text token is white.
3. In packages/ui/src/StatusStepper.tsx use the existing colors.link.onLight
   only for the current caption of a light surface. Keep the brand orange
   on rider dark paper and retain the explicit dark variant. Read the same
   NativeWind scheme as Screen. Leave the global accent token unchanged.
   Changing the shared accent in isolation can darken labels on dark screens.
4. Check ES, EN and PT with 1x and 2x text on small Android and iPhone.
   Check selected state with TalkBack and VoiceOver. Repeat registration
   and search smoke tests without sending real rides or documents.

Route dependencies include driverService and authService. The cross-module
change requires plan review for access, dispatch and money before product
work, then a separate review of the implementation. No server, permission,
registration submission or trip behavior change is proposed.
