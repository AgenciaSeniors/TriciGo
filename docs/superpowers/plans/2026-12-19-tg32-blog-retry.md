# TG-32 — Recovering a failed blog list read

The guides currently cover a successful empty list. Both mobile readers
now offer a separate retry action, while the rider can also fail partway
through loading older posts. Document these distinct recovery paths.

1. Read both profile routes and the published-post service. Match the
   real common retry label against both guides in es, en and pt.
2. Keep the refresh instructions for a successful empty result. Explain
   retry on a failed read, what happens to rows already loaded and where
   to retry an older page in the rider app. Keep driver limits separate.
3. Verify the reader screen suites with synthetic responses and run the
   help inventory, its Git fixtures, tuteo and label checks. The web error
   experience, modal synchronization and publishing are separate work.

## Checks on d9899c48

For each reader, look up common.retry in each locale. Require its exact
label in bold in the matching article. Require the rider continuation
instructions at the bottom and keep the twenty-post limit driver-only.
All six label checks and three continuation checks failed before the
edit and passed after. Both existing BlogReads screen suites passed
(10 rider and 7 driver tests). The inventory reports 228 screens,
87 features, zero pending and nine exceptions. All 15 checker tests
and locale parity passed. Test on phones before publishing.
