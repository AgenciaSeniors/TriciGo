# Vehicle pictures to choose from

One drawing per vehicle, seen from the side, in the flat style Eduardo approved on 2026-12-23 (TG-456). The rider's app, the driver's app and the web show these same drawings.

```bash
node scripts/generate-vehicle-selection.mjs
```

It writes every PNG the apps and the web load. Never edit one of those: `packages/utils/src/__tests__/vehicleSelectionArtwork.test.ts` compares each one with its drawing here.

- **Auto is an almendrón** and the triciclo is the electric three-wheeler used in Cuba.
- **There is one file per vehicle, not one per theme.** Each drawing has a thin light outline: it separates the black parts from the navy of the dark theme, and does not show on white or cream.
- **The apps' files are 56 points, not bigger.** They are drawn from 24 to 72. Android does not smooth a large reduction: a file of 128 drawn at 40 came out with its outlines dotted.
- To change a drawing, replace its PNG in this folder (square, 480 px, transparent background, with that outline) and run the script.

The markers of the maps, seen from above, are another family: `design/vehicle-markers/`.
