# TG-15 · Unmatched requests

[Reservation 12141](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12141) covers read-only screen checks of `/missed-rides` at `fa0d993e`. Use the real page and services with the screen harness. Simulate roles in the panel provider. Accept only the two read RPCs through intercepted HTTP. Use fictional data, never press a contact action and never open WhatsApp. These checks do not exercise middleware, live policies, real grants or a device.

1. Check access routing and the pending and contacted lists for operator, admin and super admin, including contact eligibility and previous coupon status. Marketing cannot open this route.
2. Follow the actual day filters through the API. Check empty responses and retries after an unavailable read, with a separate control for a successful null coupon.
3. Return older list and coupon replies after a newer selection. Compare an old success and an old refusal. Check the initial failure and refresh failure separately for misleading coupon status.
4. Run mutations in an isolated copy, followed by the untouched base and branch with one worker. Run types, lint, translations and review checks. Keep genuine failures separate from the passing suite and document a reviewed follow-up.

The page and imported code include access, dispatch and money paths. Their checklists were read alongside the general checklist. The new test and evidence match no sensitive area. The cross-review runner is unavailable. Leave all application and service changes out of this branch.
