# TG-15 · Driver contract reads

[Reservation 12186](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12186) covers the contract section in the driver record at `fa0d993e`. Exercise only the read path with invented data, intercepted HTTP and simulated role providers. Do not sign, generate, request a signed URL, download or send a document.

1. Check the profile filter, acceptance date in Cuba, the Spanish and Romanian buttons and a confirmed empty result for the three full-detail roles. Make sure marketing sees its restricted profile without a contract request.
2. Compare a blocked contract query with a genuine empty result. Confirm that an obsolete response cannot replace a different driver's contract.
3. Run mutations in disposable copies, then the new tests on the original base and the branch. Run the applicable admin checks with a single worker, plus types, lint, language parity and review checks. Keep any real failures outside the passing suite and provide a replay.

The page, role hook and imported services involve access, dispatch and money. Read the general checklist and those three checklists. Only a new test and documentation are in scope. They touch no sensitive paths. The review runner is unavailable. Leave product changes for independent review.
