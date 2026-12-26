# TG-38 · Review driver answers before publication

Driver Help still uses passenger questions. Prepare neutral driver copy separately from those live keys and from the synthetic evaluation prompts. This is editorial work for the first delivery in #1974. The protected implementation remains pending cross-plan review.

1. Verify the Spanish, English and Portuguese driver guides, current screen labels and the D30 constraints. Record a draft answer, an alternate phrasing and sources for each topic. Flag questions the sources do not settle. Keep individual account information out.
2. Add an offline reader and checks in `scripts/qa/driver-faq-review*.mjs` for the review artifact `docs/qa/tg38-driver-faqs.json`. Check missing content first. Reject incomplete locales, unknown or duplicate topics, absent guides, ambiguous search labels and publication flags. Use accent-insensitive search, with no automatic response to a driver.
3. Run the tests and manually verify examples in each language. Check against master and the updated case inventory in #1825. Confirm there are no imports from the apps or database. The open items need human review before measuring model accuracy.

No account data, model call, deployment, CMS upload, fixture import into production, app change or decision on the final personas.

## Verification commands for the reviewer

```sh
node --test scripts/qa/driver-faq-review.test.mjs
node scripts/qa/driver-faq-review.mjs es 'vehiculo'
node scripts/qa/driver-faq-review.mjs en
node scripts/qa/driver-faq-review.mjs pt 'notificacoes'
```

## Evidence

The original checkout lacked the catalog and reader. Six checks failed. Checking the labels separately caught the missing Portuguese resubmission button and the last step to save delivery settings. The final seven checks passed, including a damaged translation outside the selected language. The related suites passed 29 tests on 757db753 and 46 with #1825 at 2b2fa182c, #1968 at c62b4301b and #1974 at e1e569d6b in a disposable export.

Review one answer per topic in the three languages. These are starting points, not full coverage of the 60 evaluation questions. Only the topic IDs come from the synthetic inventory. The directions use the actual driver guide for documents, `cuenta/documentos-del-conductor`. The similarly named `cuenta/documentos` covers legal documents. For delivery settings, use the per-vehicle Cargo action. Review notes identify open policy questions. Keep the full response, sources and review notes together for editors only. Do not publish this file or use it as an approved evaluation snapshot.
