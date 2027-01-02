# TG-33 · Province identifiers for app filters

## Scope and plan

Track item 6 independently of a pilot decision. Start at 4dafc144.
A province option's value identifies a UI selection. A level-4 polygon
has an ISO code. A city rectangle or a text returned by a geocoder
cannot substitute for a polygon lookup.

1. Compare the 16 existing province options with the aggregate below.
   Require unique codes and a single row per code. Check the accented
   labels against that snapshot in tests, never as runtime identifiers.
2. Write tests for both directions using all observed codes, plus absent,
   obsolete and malformed inputs. Reject unknowns without guessing a
   province. Preserve the option order and object shape.
3. Export the two conversions from the existing cuba-geo entry point.
   Verify the focused and package suites, type checks and translation parity.

## Reproducing the reference data

Read-only check on 2026-12-18. The query returns geography only.

```sql
select iso_code, name_es, count(*) as polygon_rows from public.cuba_admin_areas where admin_level=4 group by iso_code,name_es order by iso_code limit 25;
```

The result contained 16 distinct codes with one row each. CU-02 is absent.
Artemisa and Mayabeque are CU-15 and CU-16. Isla de la Juventud is CU-99.
Compare the result with the code and label pairs in the geography test
before changing the map. An extra code, missing code, duplicate row or
label difference needs investigation before updating the fixture.

## Boundaries

Use the server's resolved level-4 code as the source for future filters.
Treat null as unresolved. The caller must supply a province key, since
some municipality keys also occur at the province level. No city matching,
coordinates, border policy, driver or ride writes, dispatch, pricing,
opening decisions or panel changes are part of this step.
