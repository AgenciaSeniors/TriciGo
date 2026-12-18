# TG-15 item 7 · Switching between two support tickets

1. Use the real support page and service with synthetic HTTP and two
   distinct fictional requesters. Check the subject, conversation and
   destination when a reply is started after the switch, for every role.
2. In a disposable test copy start the draft before changing selection.
   Observe the input, send control and intercepted request. Exercise
   delayed or failed message loading independently of draft handling.
3. Compare the passing cases against a temporary regression. Document
   discrepancies with a capture and the exact steps. Run the panel suite,
   types, lint and review checks.

Only test code and QA documentation are in scope. No server access,
messages to users, actual requests, permissions or support logic changes.
The screen calls caseOpsService. Implementation requires an independent
plan review for access and money, then a review of the code.
