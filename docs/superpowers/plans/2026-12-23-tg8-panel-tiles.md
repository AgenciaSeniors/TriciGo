# TG-8 D23: who serves the maps of the panel

Question: the panel draws `/live-map`, the record of a ride and the place
picker with Leaflet and the public tiles of OpenStreetMap. Should it move to
Mapbox, with the account the web and the apps already have, and what does that
cost? This is the evaluation D23 asks for **before** signing anything. Nothing
was contracted, no account was opened and the panel is not touched here (TG-155
is rebuilding those screens).

## Recommendation

**Mapbox Static Tiles, on the current account, with a token of its own that
only works on `admin.tricigo.com`. Expected cost: USD 0 per month.**

- The panel would need about 3,800 visits **to each** of its three maps in a
  month to leave the free tier (200,000 tile requests). At 10,000 visits to
  each it would cost about USD 160 per month.
- It is the only option that looks like the maps of the web and the apps: the
  same light and dark styles, and the colours of the brand if two styles are
  saved in Mapbox Studio with the values of `mapBasePaint`.
- Leaflet stays. Only the address of the tiles, their size and the attribution
  change, so TG-155 does not have to rebuild its maps.

If Mapbox is ruled out, **Stadia Maps Starter, USD 20 per month** fixed, is the
one to take.

Two things have to be true first, and only the owner of the account can check
them (see "Before switching").

## How sure each number is

Consulted on **2026-12-23**. The network of this session refuses the sites of
the providers, so **no price page was opened**: every figure is what the search
engine quotes from the page that is linked. "Two values" means the quotes
disagree, and both are given. Open the links before paying for anything.

| Provider and product | Published price | Free tier | Source |
| --- | --- | --- | --- |
| Mapbox Static Tiles API (raster, for Leaflet) | USD 0.50 per 1,000 from 200,001 to 2 million, 0.40 up to 4 million, 0.30 up to 20 million | 200,000 requests a month. **20,000 if the account has no payment method** | [pricing](https://www.mapbox.com/pricing), [sign-up guide](https://docs.mapbox.com/accounts/guides/signup/), [Static Tiles API](https://docs.mapbox.com/api/maps/static-tiles/) |
| Mapbox GL JS (vector, what the web uses) | USD 5.00 per 1,000 map loads from 50,001 to 100,000, then less | 50,000 loads a month. 5,000 with no payment method | [pricing](https://www.mapbox.com/pricing), [GL JS pricing](https://docs.mapbox.com/mapbox-gl-js/guides/pricing/) |
| Stadia Maps | Starter USD 20 a month with 1,000,000 credits, then 0.03 per 1,000. Standard USD 80 with 7,500,000. A raster tile is 1 credit | 200,000 credits, **not for commercial use** | [pricing](https://stadiamaps.com/pricing/), [maps](https://stadiamaps.com/products/maps/) |
| MapTiler Cloud | Flex, two values: USD 25 or 30 a month with 500,000 requests, then 0.10 or 0.15 per 1,000 | Exists, **not for commercial use** | [pricing](https://www.maptiler.com/cloud/pricing/), [terms](https://www.maptiler.com/terms/cloud/) |
| OpenStreetMap public tiles (today) | None | No contract, no guarantee: it can block a site without notice and discourages heavy use | [tile policy](https://operations.osmfoundation.org/policies/tiles/) |

An earlier quote of the Mapbox page gave very different figures for Static
Tiles (USD 7.00 per 1,000 after 10,000 free). They did not appear again in a
search limited to the site of Mapbox, and they do not match its own sign-up
guide, so they are taken as the price of another product. It is the first thing
to confirm: with them, 1,000 visits to each map would cost about USD 290.

## What the panel uses

[#1929](https://github.com/AgenciaSeniors/TriciGo/pull/1929) counted the tiles
Leaflet asks for in a scripted visit: open the map, frame two points, move one
tile and zoom once. Its script was run again here and gives the same numbers.
It was also run with tiles of 512 px, the size Mapbox serves by default, which
cover four times the area for the same request:

| One visit, map 960 px wide | 256 px tiles (#1929) | 512 px tiles |
| --- | ---: | ---: |
| Live map, 600 px tall | 51 | 18 |
| Record of a ride, 320 px tall | 33 | 14 |
| Place picker, 256 px tall | 32 | 20 |
| **One visit to each** | **116** | **52** |

On a phone (320 px) the three add 60 and 28. Refreshing the drivers every few
seconds asks for no new tile, so the size of the fleet does not matter. These
are scripted visits, not measured traffic: nobody has counted how many times a
day the team opens each map.

## Cost per month

Map 960 px wide, no tile taken from the browser's cache:

| Visits to **each** of the 3 maps | Requests (512 / 256 px) | Mapbox, 512 px | Mapbox, 256 px | Stadia Starter, 256 px | MapTiler Flex, 512 px |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 5,200 / 11,600 | 0 | 0 | 20 | 25 to 30 |
| 1,000 | 52,000 / 116,000 | 0 | 0 | 20 | 25 to 30 |
| 3,800 | 197,600 / 440,800 | 0 | 120 | 20 | 25 to 30 |
| 10,000 | 520,000 / 1,160,000 | 160 | 480 | 25 | 27 to 33 |

In USD. 1,000 visits to each map are 100 a day between the three, every day of
the month. The 512 px size is not a detail: it is what keeps Mapbox free.

Drawing the panel with Mapbox GL JS instead is also free up to 50,000 map loads
a month, but those loads are shared with tricigo.com and the panel would have to
leave Leaflet. It is worth it only if TG-155 needs a map that rotates or draws
thousands of points.

## What each one allows

| | Mapbox | Stadia | MapTiler | OSM today |
| --- | --- | --- | --- | --- |
| Commercial use | Yes | From Starter | From Flex | Tolerated, no guarantee |
| Restricted by domain | Token with a list of URLs. Another site gets a 403. No wildcards, localhost has to be added ([tokens](https://docs.mapbox.com/accounts/guides/tokens/)) | By domain, with no key in the code ([authentication](https://docs.stadiamaps.com/authentication/)) | Key limited to the chosen domains | None |
| Dark theme | `dark-v11`, the one of the web | Alidade Smooth Dark | Not confirmed for raster | None |
| Same look as the web and the apps | Yes | No | No | No |
| Stops or charges at the limit | Charges | Stops, unless overage is turned on | Charges, with a spending limit | Can block |

The restriction by domain works with the panel as it is: it already answers
`Referrer-Policy: strict-origin-when-cross-origin`, which sends the domain and
never the page. A provider still learns which area is on screen from the tiles
it is asked for. That is true of OpenStreetMap today too.

## Before switching

Only the owner of the account can do the first two:

1. In the Mapbox account, check that there is a payment method (without it the
   limit is 20,000 requests, about 380 visits to each map) and that no other
   product is already using the free tier of Static Tiles. The web uses GL JS
   and the apps use the mobile SDK, which are counted apart.
2. Create a public token only for the panel, restricted to
   `https://admin.tricigo.com`, with only the scopes to read styles and tiles.
   Never the token of the apps: a token restricted by URL does not work in them.
3. Pass it to the build as a public variable of the repository. `deploy-admin.yml`
   passes no Mapbox token today, which is why a Mapbox screen of the panel once
   shipped as an error.
4. In the three maps: `tileSize: 512`, `zoomOffset: -1`, `@2x`, light and dark
   with the theme of the panel, the Mapbox logo and its attribution, and a
   visible message when the tiles do not load.
5. Set a usage alert and look at the invoice after the first month.

Until then the panel stays as it is. It works, but on a service that owes us
nothing.
