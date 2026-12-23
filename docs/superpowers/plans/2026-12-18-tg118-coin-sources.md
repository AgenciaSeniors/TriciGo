# TG-118 — Preserve independent TriciCoin artwork

## Scope and evidence

On 97b084b7 step 6 of the brand regenerator crops the large logo into every small
coin, including the client 3x file. The proposed small illustration has no
lettering. Rebuilding it from the large logo would bring the letters back.

The client wallet uses logo at 26 and 40 points, small at 28 and stack at 80.
HomeClient and the web booking flow share a 48 px file displayed at several sizes,
including 24, 32 and 36 px. The driver tree has matching files. This local tool
uses Node and sharp and imports no app service. No sensitive review area matched.
Leave the artwork, app code and choice of illustration at each size to a later pass.

## Plan

1. Exercise the CLI in a disposable directory with distinct translucent fixtures.
   Prove the old script cannot export only coins. Check all paths, source identity,
   alpha, dimensions, repeatability and an invalid final master before any writes.
2. Use the three client 3x files as independent originals. Keep the ordinary run
   limited to small coins in step 6. Export all three families only on explicit
   request. Reject unknown selectors before running other brand steps.
3. Rehearse on copies of today's assets and inspect all 19 files. Check the
   repository has no PNG changes. Run the PR and review area checks.

## Artwork handoff

After Eduardo supplies approved square transparent PNGs, replace only these
originals in apps/client/assets/coins and run
`node scripts/regenerate-brand-images.js --only=coins` in a clean worktree.

| Original | Client and driver sizes (px) | Web size (px) |
| --- | --- | --- |
| tricoin-small@3x.png | 24, 48, 72 | 48 |
| tricoin-logo@3x.png | 120, 240, 360 | — |
| tricoin-stack@3x.png | 80, 160, 240 | — |

Inspect all outputs and compare a second export. Check light and dark wallet and
booking surfaces on device and web for old lettering, clipping and contrast.
Check the 26-point logo in particular. Take separate evidence for those checks.
A successful export cannot establish legibility or absence of embedded lettering.

## Follow-up scope requested by Eduardo

Eduardo delegated the artwork after the tool handoff. Reuse the gold medallion
and covered Cuban tricycle motif. Show the full TriciCoin name on the large face
and use a large, high-contrast tricycle without letters for compact artwork.
Keep the stack recognizable at 80 points. Do not change app components or text.

1. Record the current lettering failure and compare the bounds of the old files.
2. Produce three transparent illustrations and feed their independent client
   masters to the exporter. Keep existing file names, density scales and types.
3. Verify decoded pixels, alpha margins, matching pairs, deterministic reruns,
   total byte change and a light/dark contact sheet at actual display sizes.
   Check the mobile build classification with the PR gate. Do not claim device QA.

### Artwork results

The previous three designs showed TRC. The previous 360 px logo occupied only
226 px horizontally, starting at x=116. It failed the centered-art check. The
new large coin reads TriciCoin. The small and stacked versions use a covered
passenger cycle without text. The separate illustrations were generated from
the previous designs and exported as indexed PNGs with alpha. The client 3x
masters include transparent padding of 3 px (small) and 4 px (logo and stack).
The generator retains their bytes and encodes lower scales with a 256-color
palette to keep the combined files below the previous footprint.

| Files | Before (bytes) | After (bytes) |
| --- | ---: | ---: |
| Client, all nine | 261625 | 155559 |
| Driver, all nine | 261625 | 155559 |
| Web | 5156 | 2787 |
| Total | 528406 | 313905 |

All 19 files decoded, kept their dimensions and transparent corners, and
matched on two consecutive exports. The 48 px web file matches small@2x.
The eight CLI and asset tests pass. An offline Chromium sheet on white and
dark backgrounds covered 24, 26, 28, 32, 36, 40, 80 and 120 CSS px. The
lettered logo is hard to read at 26 px. Prefer the small illustration there
in a separate wallet change after area review. The sheet does not exercise
the actual booking or wallet flows. Device and in-app checks remain open.
No native dependency, config field, permission or app component changed.

### Artwork revision (23/12/2026)

Eduardo did not approve the gold bicitaxi medallion above. He asked for the
coin to use the electric tricycle he approved for the vehicle picker (TG-456),
keeping the TriciCoin name that replaced TRC.

The three client 3x masters were redrawn as flat coins in the style of the
approved vehicle set. Solid fills, one hard-edged shadow from the top left
and a Trici Black (#111111) outline. The rim is brand orange (#FF4D00) with
a dark orange (#BF3800) crescent. The face uses the palette's warm accent
(#FFB547, `cuban.warm`), which the apps already use for prices. The tricycle
is the approved `seleccion_triciclo.png`, scaled and pasted unchanged, not
generated again. The large face adds "TriciCoin" in Bricolage Grotesque Bold
(the display face of the apps) in Trici Black, 10.75:1 on the face. The
small coin and the stack show the tricycle without text. The two lower coins
of the stack show only their dark orange edge.

The masters were encoded as 256-color PNGs with alpha and fed to
`node scripts/regenerate-brand-images.js --only=coins`. All 19 files keep
their names, sizes and transparent corners. A second export is byte
identical, and the eight CLI and asset tests pass. The 19 files total
192331 bytes, down from 313905 for the rejected set and 528406 on master.

The lettered logo is still unreadable at the 26-point wallet size. The
earlier note stands: prefer the small coin there in a separate wallet
change. Device and in-app checks remain open.
