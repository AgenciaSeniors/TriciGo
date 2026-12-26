# TG-8 D23 — measuring panel tile volume before choosing a provider

## Plan and boundaries

Estimate the number of raster tile creations for three scripted journeys
at two container widths. Use Leaflet from the checkout and synthetic points.
Count the grid events without loading any images. Compare initial view,
movement and zoom, then repeat on a new map. Include a stationary control
so a data refresh is never counted as a new map by default.

The scope is a planning input for [TG-8](https://edua56621636.atlassian.net/browse/TG-8).
No live routes, account access, credentials, network calls, provider choice,
admin component edits, attribution changes or deployments. Keep the
[existing proposal](https://github.com/AgenciaSeniors/TriciGo/pull/1568)
and the TG-155 work separate.

## Findings on 757db753

The live map and ride record start at `[21.5, -79.5]`, zoom 7. Both use
[MapFitBounds](../../../apps/admin/src/components/maps/MapFitBounds.tsx)
with 32 px padding and a maximum fit zoom of 15 for multiple points.
The [place picker](../../../apps/admin/src/components/PartnerPlacePicker.tsx)
starts at zoom 16 and recentres on an address search. The ride and picker
heights assume a 16 px root font. Live height and both widths are scenarios,
not observed traffic or a prediction of actual viewport sizes.

Each row counts 256 px grid tiles created on a fresh map. Frame means fit
two synthetic points, or recentre the picker. Pan moves one tile east. Zoom
adds one level. Setting the same view again created zero additional tiles.

| View | CSS pixels | Initial | Frame | Pan | Zoom | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Live | 320 × 600 | 8 | 12 | 4 | 6 | 30 |
| Live | 960 × 600 | 20 | 12 | 3 | 16 | 51 |
| Ride | 320 × 320 | 4 | 6 | 2 | 4 | 16 |
| Ride | 960 × 320 | 10 | 12 | 3 | 8 | 33 |
| Picker | 320 × 256 | 4 | 4 | 2 | 4 | 14 |
| Picker | 960 × 256 | 10 | 10 | 2 | 10 | 32 |

For one visit to each view, the totals are 60 and 116 creations. Counting
each zoom, column and row once across all three views gives 44 and 73.
The example reuses two points intentionally. That overlap is not a
measured cache hit rate. Different styles, address searches, map sizes,
animations, retries and operator behaviour will change the result.

## Cost and privacy checks before choosing a provider

For 100 visits per view with these exact actions and no reuse, budget for
6,000 or 11,600 creations. For a different mix, multiply each row total
by that row's monthly visits and sum. Do not multiply by fleet size or
the polling interval. New points do not imply a map remount.

1. Ask the account owner for the applicable Mapbox product, billing unit,
   current usage, allowance and tier rates. A Leaflet tile creation is not
   evidence of a billable request or a Mapbox GL map load. If the offer
   bills raster requests, compare the invoice with and without the
   incremental requests at the account's existing volume. A price per
   thousand applies only within its tier. No dollar amount is confirmed.
2. In an approved test environment, measure aggregate tile requests and
   bytes by view for cold and warm visits. Compare like tile sizes, pixel
   ratios and billing units. Do not store URLs, tile indices, addresses,
   user identifiers or trip coordinates. Tile coordinates can reveal a
   location even when no marker is sent to the provider.
3. Have the account owner confirm permitted panel origins and domain
   restrictions. Before any rollout, check allowed and disallowed origins,
   visible attribution, error feedback and both themes on the actual
   candidate. Revisit the map components after TG-155. Any implementation
   that reaches protected services or deployment requires independent
   review. This exercise never loads the admin app or requests a tile.

## Offline replay

From the repository root with dependencies installed (Leaflet 1.9.4 and
jsdom 28.1.0), run the block below with Node. A plain grid creates empty
divs. It does not have a URL template or tile server. The same inputs must
produce the same results on a second map. As a negative control, changing
the horizontal pan to zero failed the movement assertion.

```sh
node <<'NODE'
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { window } = new JSDOM('<main></main>');
global.window = window;
global.document = window.document;
const L = require('leaflet');
const node = document.querySelector('main');
const a = [23.13, -82.36], b = [23.12, -82.39];
const fit = { padding: [32, 32], maxZoom: 15 };

const distinct = new Map([[320, new Set()], [960, new Set()]]);
function run(view, width, height) {
  const picker = view === 'picker';
  Object.defineProperties(node, {
    clientWidth: { configurable: true, value: width },
    clientHeight: { configurable: true, value: height },
  });
  const map = L.map(node, {
    zoomControl: false, attributionControl: false, zoomAnimation: false,
    fadeAnimation: false, inertia: false,
  }).setView(picker ? a : [21.5, -79.5], picker ? 16 : 7);
  const ids = [];
  const grid = L.gridLayer({ tileSize: 256, updateWhenIdle: true });
  grid.on('tileloadstart', ({ coords: { z, x, y } }) => ids.push([z, x, y].join('/')));
  grid.addTo(map);
  const cold = ids.length;
  assert(cold > 0);
  if (picker) map.setView(b, Math.max(map.getZoom(), 16), { animate: false });
  else map.fitBounds([a, b], { ...fit, animate: false });
  const framed = ids.length;
  assert(framed > cold);
  map.setView(map.getCenter(), map.getZoom(), { animate: false });
  assert.equal(ids.length, framed);
  map.panBy([256, 0], { animate: false });
  const moved = ids.length;
  assert(moved > framed);
  map.setZoom(map.getZoom() + 1, { animate: false });
  assert(ids.length > moved);
  assert.equal(node.querySelectorAll('img').length, 0);
  for (const id of ids) distinct.get(width).add(id);
  map.remove();
  return [cold, framed - cold, moved - framed, ids.length - moved, ids.length, new Set(ids).size];
}

for (const [view, height] of [['live', 600], ['ride', 320], ['picker', 256]]) {
  for (const width of [320, 960]) {
    const row = run(view, width, height);
    assert.deepEqual(run(view, width, height), row);
    console.log(view, width, height, ...row);
  }
}
for (const [width, ids] of distinct) console.log("combined", width, ids.size);
window.close();
NODE
```
