# TG-32 · Reading, publishing and changing a public page

1. Compare the reader on both apps and the web with the panel editors.
   Check audience boundaries, draft and published states, translations
   and whether any editor operation also contacts users.
2. Remove only blog, panel-posts and panel-content from the pending list.
   Confirm that the coverage check reports the missing notes and guides.
3. Document the three features and write the five audience guides in
   Spanish, English and Portuguese. Verify labels and links against the
   source and exercise relevant local tests. Do not publish, send
   notifications or connect to production.

## Verification

- At 4a5b119c, removing the three pending entries before writing the
  guides made `node scripts/check-docs.mjs --base 4a5b119c` report three
  missing notes and five missing Spanish articles. The default and
  explicit-base checks now report 228 screens, 87 features, 40 pending
  and 9 exceptions. All 15 checker tests and i18n parity passed.
- Across the 15 new localized articles, a temporary check compared 93
  highlighted controls with the locale files and Spanish web index, and
  33 route references with both this branch and master fa0d993e.
- In a disposable checkout of fa0d993e, 198 tests passed. Run Vitest with
  `--maxWorkers=1` in each package. Web `blog` passed 82 cases, utils
  `adminPanelAccess announcementCta` passed 64, and admin
  `contentEditors massSends` passed 43.
- The remaining nine were temporary screen probes. In both apps open a
  synthetic published card with different Spanish and English bodies in
  es, en and pt. Check the selected body, published filter and request
  limits of 10 for the rider and 20 for the driver. In the panel open
  terms, privacy and FAQ in turn. Cancel a title change, reopen, change
  one field and save. Check a single patch for that slug with both
  languages and the synthetic editor, then an audit request.
- Overlaying the draft on fa0d993e also passed the coverage check,
  52 admin tests including the editor probes and team digest copy,
  two digest timing cases and 13 copy checks. These are overlapping
  checks. All service responses were synthetic. No device, live CMS,
  publication or notification delivery was tested.
