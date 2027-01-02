# Driver assistant navigation review (TG-38)

The offline grader checks the action category. A reviewer still needs to distinguish
a correct destination from a different screen or an action taken for the driver.

1. Compare the navigation case IDs with the four destinations in TG-38. Trace each
   route and its visible labels through the driver app and the three locale files.
2. Add a failing Node test for navigation coverage and the localized paths in the
   reviewer guide. Include a separate offline-to-online prompt outside the benchmark.
3. Document expected destinations and stopping points. Exercise wrong labels and
   destinations, then run all offline checks. Keep the 90 cases and scores unchanged.

No model calls, account access, app changes, live transactions or device validation.
