# TG-33 · Reading the provincial transport directory

## Problem

The passenger guide asks readers to select their city if listed. The
province page also lists municipalities without a city page. For those
names there is nothing to select. Readers need a way to continue from
the province and to find the coverage explanation.

## Plan

1. Render the province pages from `apps/web/src/app/transporte`
   with local fare and article fixtures. Count linked and plain names,
   verify that the province itself links to the booking form and trace
   the coverage link in `CoverageNote` to the directory anchor.
2. Compare the passenger guides in Spanish, English and Portuguese
   with those results. Record missing information before any correction.
3. Update the three guides and `docs/features/transport.md` only. Preserve
   Spanish button labels and the airport instructions. A name in the
   directory cannot establish service availability or a pilot decision.
4. Repeat the content checks. In `apps/web` run
   `vitest run --maxWorkers=1 cubaPages coverageClaims transporteReflow`.
   Verify the help inventory and language parity.

The site, booking logic, prices and coverage policy stay unchanged.
No browser sessions, live requests, devices or real trips are required
to check the structure of these server-rendered links.
