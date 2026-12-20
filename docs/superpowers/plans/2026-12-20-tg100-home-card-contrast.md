# TG-100 · Contrast on the redesigned rider home cards

## Plan and boundary

Reproduce [comment 12589](https://edua56621636.atlassian.net/browse/TG-100?focusedCommentId=12589)
with an actual rendered last-ride shortcut, then check the same card surface in
the partner carousel. Measure both themes and check the proposed foregrounds
on the same surfaces. Use only a simulated ride and partner. Reuse the TG-83
home fixture with fake REST handlers and inert map views.

The implementation needs plan review for access, dispatch and money. Rider home
imports customerService, rideService and walletService. PartnerPlacesCarousel
imports partnerPlaceService. The carousel also appears in AddressSearchInput.
The opposite-model runner was absent. This branch changes only the plan.
Keep services, discounts, location, navigation and #1578 out of this patch.

## Reproduction

From the repository root, run the block in a disposable checkout with installed
workspace dependencies. The probe runs against synthetic data and removes its
temporary test file. It intentionally fails on the affected colors.

```bash
(
  set -eu
  cd apps/client
  dir=src/screens/__tests__
  probe=$(mktemp "$dir/homeCards-XXXXXXXX.screen.test.tsx")
  trap 'rm -f "$probe"' EXIT
  cat "$dir/returnSuggestion.screen.test.tsx" > "$probe"
  cat >> "$probe" <<'PROBE'

import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { setThemeMode } from '@/stores/theme.store';
import { contrast, over, parseColour } from './colour';
import { blend, toHex } from '../../__tests__/contrast';

it.each(['dark', 'light'] as const)('TG-100 cards %s', async mode => {
  const tokens = mode === 'dark' ? cubanDark : cubanLight;
  setThemeMode(mode);
  backend.onPath('/rest/v1/rpc/get_nearby_partner_places', () => json([{
    id: 'demo', name: 'Demo', discount_percent: 12, distance_m: 640,
    ...CAPITOLIO, tagline: 'Test offer', municipality: 'Centro',
  }]));
  setFakeLocation(AT_THE_CORNER.latitude, AT_THE_CORNER.longitude);
  await openHome();
  await waitFor(() => getButton('Volver a El Capitolio, Prado'));
  await waitFor(() => getByText('Test offer'));
  for (const label of ['¿Volver a', 'Test offer', 'CENTRO · 0.6 KM', '-12% EN TU VIAJE']) {
    const el = getByText(label);
    let node: HTMLElement | null = el;
    let bg = '';
    for (; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      expect(Number(style.opacity || 1)).toBe(1);
      const color = style.backgroundColor;
      if (!bg && color && parseColour(color)[3] === 1) bg = color;
    }
    expect(bg).toBeTruthy();
    const ink = over(getComputedStyle(el).color, bg);
    const candidate = label.startsWith('-') ? colors.brand.black
      : mode === 'dark' ? tokens.ink.secondary : tokens.ink.subtle;
    console.log(mode, label, ink, bg, contrast(ink, bg), contrast(candidate, bg));
    expect(contrast(candidate, bg)).toBeGreaterThanOrEqual(4.5);
    if (label !== '¿Volver a') {
      // A modeled group opacity over home paper, excluding the native ripple.
      const pressed = (color: string) => blend(toHex(color), 0.92, tokens.bg.paper);
      expect(contrast(pressed(candidate), pressed(bg))).toBeGreaterThanOrEqual(4.5);
    }
    expect.soft(contrast(ink, bg), label).toBeGreaterThanOrEqual(4.5);
  }
}, 30000);
PROBE
  ../../node_modules/.bin/vitest run "$probe" -t 'TG-100 cards'
)
```

## Results and proposed changes

On `757db753`, two probes fail across five label/theme pairs. The unrelated
empty-wallet warning comes from the TG-83 fixture. Home rendered both cards.
The values below are ratios to 1. Candidate colors are calculations on the
measured backgrounds, not a run of modified product code.

| Text | Light now → candidate | Dark now → candidate |
| --- | ---: | ---: |
| Return prompt, partner tagline, municipality and distance | 5.51 → 5.51 | 4.29 → 10.01 |
| Partner discount on Go Orange | 3.33 → 5.68 | 3.33 → 5.68 |

1. After plan review, add the two probes to the existing return suggestion
   suite. Restore theme in teardown and check the unchanged button action.
2. In `apps/client/app/(tabs)/index.tsx` use `tokens.ink.secondary` in dark
   mode for `home.go_back_to` on the raised card. Keep `ink.subtle` in light mode.
   Leave section headings on paper alone. Reconcile against the final #1578
   diff first. Its head `fe83cb68` and the sync snapshot `c5020b31` both still
   use `ink.subtle` here.
3. In `apps/client/src/components/PartnerPlacesCarousel.tsx` apply the same
   foreground choice to tagline and location line. On the 9 px discount use
   `colors.brand.black` from the current redesign over the existing orange.
   Preserve the amount, destination, icon and accessibility label.
4. Require 4.5:1 or better at rest and on press. The 92% group over home paper
   gives at least 4.64:1 for the proposed partner metadata and 4.91:1 for
   the badge. Check actual Android ripple and the search sheet background
   separately. Test with and without tagline, municipality and photo, no GPS,
   an empty list and a selected partner. On a device at 360 dp in both themes,
   check Home and address search for clipping, duplicate suggestions or
   changed tap behavior. Keep TG-83's destination and pricing assertions.

## Verification commands for the reviewer

Run the block above, then run the existing control suites. They passed 19/19
on the baseline. These controls do not measure the failing colors.

```bash
(cd apps/client && ../../node_modules/.bin/vitest run returnSuggestion homeHeaderFit homeRecentsRepeat homeThemeToggle --maxWorkers=2)
printf '%s\n' 'apps/client/app/(tabs)/index.tsx' apps/client/src/components/{PartnerPlacesCarousel,AddressSearchInput}.tsx packages/api/src/services/partner-place.service.ts | node scripts/review-areas.mjs --stdin
```

## Plan review

Pending. Run `node scripts/cross-review-tricigo.mjs runner --caller codex`
before resuming. Review the plan with access, dispatch and money in scope,
then review the eventual code separately.
