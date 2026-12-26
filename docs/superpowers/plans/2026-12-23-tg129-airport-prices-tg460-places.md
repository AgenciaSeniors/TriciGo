# TG-129 part 3 and TG-460 | Airport prices and places that are where they say

Continues `2026-12-18-TG-129-public-fares.md` (parts 1 and 2 are merged). Both tasks correct places and distances that were not real, so they go in one PR.

## Goal

* The five airport pages give a measured distance, a time and a price for each destination (D10, D13).
* The list of popular places (`HAVANA_PRESETS`, `CUBA_CITY_PRESETS`) puts each place where a car can stop next to it.
* A service link keeps its service through the login (F03).

## The airport trips

Measured on 2026-12-23 with the public OSRM (OpenStreetMap roads for cars), without traffic, from the street of Terminal 3 (22.99803, -82.40797). Terminal 3 is `cuba_pois` 34657 and OSM w145645162.

| Destination | Place | Where a car stops | Metres | Seconds | The page said |
| --- | --- | --- | ---: | ---: | --- |
| El Vedado | Hotel Habana Libre (`cuba_pois` 195545, OSM w289803271) | 23.13934, -82.38276 | 18,215 | 1,416 | 16-18 km, 25-40 min |
| La Habana Vieja | Capitolio (OSM r12639209) | 23.13525, -82.35879 | 19,853 | 1,570 | 18-20 km, 30-45 min |
| La Habana Vieja | Plaza de la Catedral, in the text | 23.14090, -82.35230 | 20,969 | 1,676 | |
| Miramar | Miramar Trade Center (OSM n6058719193) | 23.10874, -82.44152 | 16,534 | 1,265 | 20-22 km, 30-45 min |
| Playas del Este | Hotel Tropicoco (OSM r3628765; our own row is 380 m off) | 23.17515, -82.18928 | 42,669 | 2,492 | 30-35 km, 45-60 min |
| Playas del Este | Guanabo, in the text | 23.16959, -82.12585 | 48,536 | 2,724 | |

To change a place: measure it again and change `lib/airport-routes.ts`. The line under the title and the price come from those numbers, and a test compares every "N km" and "N minutos" of the texts with them.

## The price

* `calculateBaseFare` with the metres and seconds above and the active rules, as the app does. The floor is the greater of the band minimum and the airport minimum (`get_zone_fare_minimums`, 00725).
* Only Auto and Confort. They have room for luggage and the airport minimum is theirs. A tricycle or a motorcycle for 18 to 43 km is a claim nobody has confirmed.
* The page says "aproximado", so an amount goes to the nearest 50 CUP (24,670 is shown as 24,650). The minimum is known to the peso: it is shown as it is, and nothing is shown under it. Hours that cost the same after that are one row.
* If the airport minimum could not be read, there is no price: without it, the page would say 20,036 CUP for a trip that costs 24,250. The reader now tells "no minimum" from "not read", and asks for each route with its own two ends (`tripMinimums`).
* The pages are built again every 10 minutes, like the ones with the table of prices.

## The popular places

Each one was checked in two sources, `cuba_pois` and OpenStreetMap, and moved to the street next to it that the router gives to a car. The sources, the points and the distance from the place to the street are in `packages/utils/src/__tests__/presetPlaces.test.ts`. Six of the eighteen stop more than 60 m from the centre of the place because of steps, squares for people on foot or gardens; the test names the reason of each.

## Not here

* `/cotizar`, a price for any address without a session. Eduardo's decision of 2026-12-20: keep the tables and measure cost and privacy first.
* The titles of `/uber-cuba`, `/aml` and the posts (V14). They fit since #1656 and #1668: measured again today at 320, 360 and 390 px with text at 200 %, `/uber-cuba` does not move sideways. A shorter wording belongs to who owns those texts.
