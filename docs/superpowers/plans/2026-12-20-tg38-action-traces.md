# TG-38 · Offline interaction checks for the driver app

Decision D29 (Jira 13331) requires the same behavior for four fictional
profiles. The existing model comparison records attempted writes before
confirmation. It cannot distinguish a tap on a destination from an automatic
redirect or check what happened after the driver confirmed a write.

1. Test the command with synthetic traces covering every profile, destination,
   action and interaction. Check omissions, a second tap, a wrong action,
   premature writes, cancellations and unsupported targets. Require a failing
   test run before implementing the checker.
2. Generate a blank local worksheet and validate the observed event order.
   Report only scenario keys from the known inventory. Do not collect replies,
   account details, identifiers, credentials or payment information.
3. Check shell exit codes, syntax, lint, the existing assistant tests and PR gate.

Keep this separate from the 90 model cases, spend checks, real app handlers
and account services. A designated person must check the sample and privacy
before any paid run. No model, network, device or server actions here.
