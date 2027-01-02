# TG-12 · Driver regression evidence

1. Compare the 43 linked Jira errors with the historical QA log on 21da320ab.
   Check correction PRs against the base history, including grouped fixes.
2. Add a dated index next to the driver evidence. Link each error once and
   use the QA log header to distinguish historical findings from their current
   disposition. Leave previous reports and screenshots intact.
3. Map all 14 items to related test files and a device action. Keep four
   independent result columns. Run the driver suite with synthetic data,
   verify paths and references, and check both application orders against
   other open QA log changes.
4. Follow the final build sequence recorded in TG-11. This pass runs no
   device rounds, dispatches no builds and changes no runtime behavior.
