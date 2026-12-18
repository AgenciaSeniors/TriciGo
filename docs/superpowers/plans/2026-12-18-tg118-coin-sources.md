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
