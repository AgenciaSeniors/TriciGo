# TG-15 · Date on CSV downloads

[Reservation 12325](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12325) covers only the date suffix of CSV files exported from the admin panel. The panel shows Cuba dates. Using the UTC day for the download name can label a late evening report with tomorrow's date, including next year on December 31.

1. Freeze the clock around midnight in Cuba in ordinary winter, summer and the 2026–27 extended summer period. Exercise the real CSV formatter, capture the download attribute in jsdom and prevent file or network access.
2. Run the tests against `435897fa` before changing the writer. Confirm that evening exports use tomorrow's date and midnight controls already pass.
3. Use the existing `utcIsoToHavanaLocal` conversion for the download date. Keep the prefix, ISO date shape, cell escaping, row data and all callers unchanged.
4. Repeat with different browser host zones, run the existing segment export and admin suite, types, lint, translations and PR checks. Record the failing and corrected examples.

The export helper only uses local utilities. No account, backend, amount, rate, entitlement or API change is involved. The writer, date and cell helpers, tests and plan match no sensitive paths in the review map. The local cross-review runner is unavailable.
