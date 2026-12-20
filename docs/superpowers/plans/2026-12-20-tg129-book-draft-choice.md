# TG-129 F03 — keep an explicit service when restoring a route

## Scope

Test the signed-in booking screen with a route previously saved by the
“Cambiar a Moto” action. Isolate the choice at screen mount from the
public link and login work in [part 4](2026-12-18-TG-129-public-fares.md).
Use the real screen and its existing synthetic route and backend. Compare
the selected map service with the requested one and check that the parcel
field appears for a delivery. Do not submit a ride.

1. Run one control without a draft service, one matching choice and two
   controls with an absent or unknown parameter. Retain the saved route.
2. Request delivery, car and tricycle against the saved motorcycle choice.
   Check the final selection after both mount effects, including the draft
   consumption. Repeat in a fresh test process.
3. Keep the application unchanged pending independent plan review. The
   booking and tracking paths reach access, dispatch and money. No edits to
   login, links, quotes, service eligibility, storage format or tracking.

## Reproduction on 757db753

The tracking screen saves a regular motorcycle and both endpoints under
`tricigo_book_draft` before navigating to `/book` (see
[`track/[id]`](../../../apps/web/src/app/track/%5Bid%5D/page.tsx#L1082)).
This test starts with that draft already present in the same tab. It models
an interrupted navigation followed by opening another service link. It
does not measure how often this happens.

In a disposable checkout with dependencies installed, run from the repository
root. The command creates a sibling of the existing test only for this run.
The fixture uses a signed-in synthetic rider, fake backend and stubbed map.
The page sends its final selection to the map.

```sh
set -eu
cd apps/web
base=src/screens/__tests__/bookSummary.screen.test.tsx
probe=src/screens/__tests__/bookDraftPriority.screen.test.tsx
test ! -e "$probe"
cp "$base" "$probe"
trap 'unlink "$probe"' EXIT
cat >> "$probe" <<'CASES'

describe('TG-129 explicit service and restored route', () => {
  it.each([
    ['mensajeria', false, 'mensajeria'],
    ['moto_standard', true, 'moto_standard'],
    ['', true, 'moto_standard'],
    ['unknown', true, 'moto_standard'],
    ['mensajeria', true, 'mensajeria'],
    ['auto_standard', true, 'auto_standard'],
    ['triciclo_basico', true, 'triciclo_basico'],
  ] as const)('service=%s, saved moto=%s, expect %s', async (service, moto, expected) => {
    window.history.replaceState({}, '', service ? '/book?service=' + service : '/book');
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
      ...DRAFT, serviceType: moto ? 'moto_standard' : undefined,
    }));
    await renderScreen(BookPage);
    await waitFor(() => {
      expect(h.map.props?.pickup).toMatchObject({ latitude: DRAFT.pickup.latitude });
      expect(h.map.props?.dropoff).toMatchObject({ latitude: DRAFT.dropoff.latitude });
    });
    expect(sessionStorage.getItem('tricigo_book_draft')).toBeNull();
    if (expected === 'mensajeria') expect.soft(() => getField('¿Qué envías?')).not.toThrow();
    expect(h.map.props?.selectedServiceType).toBe(expected);
  });
});
CASES
../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache "$probe" -t 'TG-129'
```

Two fresh runs reproduced the same three failures. All seven cases restored
the endpoints and consumed the draft. The four controls also passed together
in isolation.

| Query choice | Draft service | Expected | Screen result |
| --- | --- | --- | --- |
| mensajeria | absent | mensajeria | mensajeria, parcel field visible |
| moto_standard | moto_standard | moto_standard | moto_standard |
| omitted | moto_standard | moto_standard | moto_standard |
| unknown | moto_standard | moto_standard | moto_standard |
| mensajeria | moto_standard | mensajeria | moto_standard, parcel field missing |
| auto_standard | moto_standard | auto_standard | moto_standard |
| triciclo_basico | moto_standard | triciclo_basico | moto_standard |

## Proposed correction, awaiting cross-plan review

The [query effect](../../../apps/web/src/app/book/page.tsx#L191) sets a
recognized service. The [draft effect](../../../apps/web/src/app/book/page.tsx#L627)
runs later in the same mount and selects the saved motorcycle unconditionally.
This happens even when the exact query reaches the screen.

Resolve the initial choice once, using the existing service list. If the URL
names a supported service, use it. Otherwise retain the existing motorcycle
fallback or the current default. Leave coordinate validation and one-time
draft consumption in place. Keep the existing eligibility checks including
the sports motorcycle fallback. Never reapply the initial selection after a
rider picks another service. No stored draft may authorize a ride or change
server pricing.

After independent plan review, put the cases in the original test suite,
verify all seven pass and cover a manual selection after mount, a malformed
draft and a restricted vehicle. Repeat the following unaffected controls
(45 tests passed on the baseline).

```sh
cd apps/web
../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache bookSummary.screen \
  bookSignedOutRedirect bookAddresses.screen bookDeliveryForm.screen bookZoneMinimum.screen
```

Before closing F03, also verify the four public links and both signed-out
paths in a browser. The public link and redirect currently drop the choice
before this code runs. These screen tests bypass those steps. Review the
full implementation range independently before delivery.
