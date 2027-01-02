# TG-32 — Safety resources and SOS by role

1. Trace the two safety centers, web profile, active ride controls and
   report destinations. Check the guest ride exception, missing location
   and inactive driver cases separately.
2. Trace incident visibility, open alerts and controls in the panel for
   each role. Keep safety guidance separate from general case handling.
3. Register the entry points and audiences. Retire both pending IDs and
   confirm the missing articles fail the inventory check. Add the two
   technical notes and all three languages for each article.
4. Verify routes, localized labels and both inventory bases. Use only
   isolated local test fixtures with mocked calls and messaging. No live
   service requests, alerts, calls, contact changes or publication.

## Local evidence, December 18

The first coverage run against a37b5baa failed for two missing notes and
seven Spanish articles. The final comparison with that commit and with
master passed at 54 pending features. All 15 checker tests passed. A
local check matched the 144 highlighted labels to the relevant keys
and verified the 66 screen references in these 21 files. Panel controls
retain their Spanish labels in all languages.

The related suites passed 164 cases, including 30 client, 7 driver,
20 web, 58 admin, 12 API and 37 utilities. The emergency tests use
intercepted calls and synthetic responses. They cannot establish call
connection, message receipt, live flags or physical device behavior.

An additional temporary jsdom check used the panelPeople fixture with
one synthetic critical SOS. For each of admin, super admin, operator
and marketing it rendered the list and the detail for open, investigating
and resolved states. All 16 cases passed. It checked the labels, the
absence of detail links in list rows and availability of the next action
for each role. No action was submitted.
