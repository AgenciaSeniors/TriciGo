# TG-8 · D21 map appearance

## Scope and verification plan

[Decision D21](https://edua56621636.atlassian.net/browse/TG-8?focusedCommentId=13325)
selects Base A, Route 1, Pickup 1, vehicle family A and T1. The
[original SVG examples](https://github.com/AgenciaSeniors/TriciGo/blob/f0acc669e2c0b97f87fd3d5829a12bc68b19d20e/docs/superpowers/plans/2026-12-18-tg8-maps-proposal.html)
in #1568 predate that choice. Scope here is an offline design check.

1. Sample the solid fills and strokes of Base A in both themes. Check ordinary labels
   at 4.5:1 and essential non-text shapes at 3:1 using unrounded WCAG 2.x ratios.
2. Reproduce the risk of keeping the existing line opacity during a palette swap.
   Check the core against its immediate casing and the visible route against each
   surface. Check the pickup both on the map and where it meets the route.
3. Retest with the proposed adjustments below using
   `pnpm exec vitest run scripts/qa/map-appearance.test.ts` from the repository root.
   The test imports the existing theme and client contrast helper. It runs offline.

The apps, services, published styles, attribution, language selection, downloads
and tile provider stay untouched. This does not approve product implementation.

## Which colors carry the shape

Use the selected SVG fills from sections 3, 4, 6 and 7. The label adjustments
are recommendations for the next visual review. Eduardo selected the variants,
without approving new label values.

| Layer | Light | Dark |
| --- | --- | --- |
| Land / building / park / water | #F4F4F2 / #EAEAE7 / #E6E8E1 / #D5DADF | #14141F / #1B1B2A / #181826 / #0B0B14 |
| Street / arterial / road edge | #FFFFFF / #FFFFFF / #DCDCD8 | #2A2A3D / #34344A / #0D0D1A |
| Small labels, sample → candidate | #737373 → #525252 (neutral 600) | #8A8A9A → #A3A3A3 (neutral 400) |
| Route center / casing | #FF4D00 / #7A2400 | #FF4D00 / #421100 |
| Pickup disc / dot and rim | #111111 / #FFFFFF | #FFFFFF / #111111 |

The SVG uses 9–11 px map labels. Test each possible underlying solid even if
the example places a given label elsewhere. Values below are ratios to 1,
rounded only for display.

| Pair | Light | Dark |
| --- | ---: | ---: |
| Sample label, weakest background | 3.37 water | 3.56 arterial |
| Candidate label, same background | 5.55 | 4.80 |
| Opaque orange on casing | 3.04 | 4.81 |
| Route against weakest base, using the visible layer | 7.18 casing on water | 3.64 center on arterial |
| Pickup disc against weakest base | 13.42 | 12.10 |
| Pickup dot or rim against disc | 18.88 | 18.88 |

**Use both route strokes at full opacity.** On light water the orange alone
gives 2.36. On dark streets the casing alone gives 1.14. Keep the same geometry,
rounded joins and ends on both layers. Leave the orange center visible along
the full solid segment. Where the approach uses dashes, the casing alone
cannot be relied on to signal the route in dark mode.

At master `757db753`, both apps' `RideMapView`, web `BookingMap` and
`TrackingMap` use `ROUTE.main.opacity = 0.75` from
`packages/utils/src/mapStyles.ts`. Replacing just the color would produce
2.59 on a white street and 2.90 on a dark street. Even over the new casing,
that opacity reduces the center against the light-theme casing to 2.36 and
the resulting center against the dark arterial to 2.52. The fixture models
8-bit sRGB source-over on flat fills. Shadows, blur and antialiasing require
rendered checks.

## Handoff for implementation and device checks

- Match the SVG center / total widths in its own units. Rider approach uses
  4 / 7 with 8 on, 6 off on the center and a continuous casing. The preview
  beyond pickup uses 5 / 8, the active ride 6 / 9 and driver navigation 7 / 10.
  Convert dash lengths to the renderer's line-width units where required.
- Draw Pickup 1 above both strokes. The example has radius 13, rim width 3,
  center radius 4.5. Preserve those proportions at the existing marker size.
  Keep the white rim in light mode where the black disc meets the dark casing.
  Check both endpoints on Android. BUG-218 originally reduced line width and
  opacity because the route could obscure the markers.
- Family A uses black top-down silhouettes with a white outline and orange
  detail. Keep heading and the TG-66 sport-bike glow. Check pickup visibility
  during overlap, with the map rotated and while the vehicle moves.
- [TG-69](https://edua56621636.atlassian.net/browse/TG-69?focusedCommentId=10677)
  closed with the full route and green progress intact. D21 later selected T1.
  For T1 clip **both** strokes and any shadow to the remaining route, omit the
  green overlay and check turns, GPS drift and rerouting for stray segments.
  The earlier closed PR #1386 did not deliver T1.
- Before product edits, review the implementation plan across mobile and web,
  including dispatch dependencies. Exercise rider and driver maps in both
  themes on a QA trip. Check small labels over actual tiles, thin edges in
  sunlight and low zoom. Record screenshots, device, build and zoom. The
  offline samples cannot establish device readability.
