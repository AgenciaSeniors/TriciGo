# TG-33 · Popular place coverage

Compare the 18 predefined search locations at fa0d993e to the level-four
polygons with a single grouped read of public geography. Account for every
point once, identify uncovered provinces and distinguish the in-province
inventory from the 60 km display radius. Check the UI limit, order and
missing-location behavior locally. Do not infer pickup positions from
city names or add unverified pins. Leave pilot access and prices untouched.

## Inventory on 2026-12-18

The single aggregate returned all 16 level-four areas. The 18 point
indexes occur exactly once. Nine areas contain at least one pin.
These are public landmarks in ALL_PRESETS, not rider locations.

| ISO | Province or special municipality | Count | Preset labels |
| --- | --- | ---: | --- |
| CU-01 | Pinar del Río | 1 | Centro Histórico |
| CU-03 | La Habana | 8 | Hotel Nacional, Capitolio, Plaza de la Catedral, Miramar Trade Center, Universidad de La Habana, Malecón, Parque Central, Plaza de la Revolución |
| CU-04 | Matanzas | 2 | Hotel Internacional, Parque de la Libertad |
| CU-05 | Villa Clara | 1 | Monumento Che Guevara |
| CU-06 | Cienfuegos | 1 | Parque Martí |
| CU-07 | Sancti Spíritus | 1 | Plaza Mayor |
| CU-08 | Ciego de Ávila | 0 | — |
| CU-09 | Camagüey | 1 | Plaza del Carmen |
| CU-10 | Las Tunas | 0 | — |
| CU-11 | Holguín | 1 | Plaza de la Marqueta |
| CU-12 | Granma | 0 | — |
| CU-13 | Santiago de Cuba | 2 | Parque Céspedes, Hotel Casa Granda |
| CU-14 | Guantánamo | 0 | — |
| CU-15 | Artemisa | 0 | — |
| CU-16 | Mayabeque | 0 | — |
| CU-99 | Isla de la Juventud | 0 | — |

A chip can come from a neighboring province. AddressSearchInput sorts
by distance, filters to less than 60 km and takes up to eight. The cap
was checked in source. The 59 km and 61 km tests exercise the distance
rule. Reversing order and increasing the radius to 90 km on an isolated
copy failed two cases. On the unchanged component, five screen tests and
three address tests passed, plus type checking, targeted lint and locale
parity. Neither the presence of a chip nor a zero count establishes
service availability. Validate any new pickup with local operations
before adding it. No fares or launch rules changed.

## Reproduce the aggregate with the public preset coordinates

```sql
with presets(i,lat,lon) as (values
(1,23.1375,-82.3964),
(2,23.1352,-82.3599),
(3,23.1407,-82.3505),
(4,23.117,-82.4268),
(5,23.1367,-82.3838),
(6,23.1445,-82.3667),
(7,23.137,-82.359),
(8,23.121,-82.3826),
(9,20.0217,-75.8295),
(10,20.0215,-75.8289),
(11,21.3808,-77.917),
(12,20.8872,-76.263),
(13,21.8024,-79.9841),
(14,23.1547,-81.248),
(15,22.1461,-80.453),
(16,22.4025,-79.972),
(17,22.4175,-83.6978),
(18,23.0411,-81.5775)
), provinces as (select iso_code,name_es,geom from public.cuba_admin_areas where admin_level=4)
select a.iso_code,a.name_es,count(p.i) as presets, array_agg(p.i order by p.i) filter (where p.i is not null) as preset_indexes
from provinces a left join presets p on st_covers(a.geom,st_setsrid(st_makepoint(p.lon::float8,p.lat::float8),4326))
group by a.iso_code,a.name_es order by a.iso_code limit 20;
```
