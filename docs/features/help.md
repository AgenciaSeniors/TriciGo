# Help and support tickets

Both apps list the account's tickets under Profile → Help. The rider app
also has a Support screen that links to Help. The rider FAQ has a search
field. Driver Help has expandable questions, the published ones of
`support_faqs` (00800), which the panel edits; they are read again when the
language of the app changes, and without a connection it says that they
could not be loaded and keeps the contacts and the tickets. The
driver's Help also opens the [assistant](driver-assistant.md) when it is on.
Email and WhatsApp links open
external apps. The configured numbers come from `support_whatsapp_phones`
(00682), with the support contact first when available (00683).

Web `/support` offers public contact methods and FAQs. Only the ticket
section requires a session. `/contact` provides contact details, while
`/profile/help` has a signed-in FAQ and email link. Neither hosts the ticket
form. No feature flag gates these screens.

## Creating a ticket

All three forms ask for a category, a nonblank subject (up to 100 characters)
and a description (up to 5,000). The description is optional on mobile and
required on the web. The shared `createTicketSchema` accepts subjects up to
500 characters and an optional description. The UI limits are stricter.

For ride and payment issues or a complaint about the other party, the apps
offer up to five recent trips. Riders can report a driver and drivers can
report a passenger. Attaching a trip is optional. The rider app can also
prefill a report from a ride or the safety center. The web form is rider
oriented and can link a ride from a report URL after checking the customer
ID. It has no recent-trip picker. The database checks ride ownership (00653).

## Following a ticket

`supportService` reads the account's tickets newest first and each message
thread oldest first. All three detail screens hide the reply field on
resolved or closed tickets. Mobile refreshes on focus. When the first read
fails, or there is no such ticket, the apps say so instead of drawing an open
ticket with no messages. The rider app tells the two apart: it offers a retry
only when it got no answer, and a ticket of another account "is not found".
There a later read that fails keeps the conversation on screen, and an unsent
reply is cleared when the account or the ticket changes. Support replies and
status changes can trigger push attempts (00673, 00732). Delivery is not
guaranteed. A web request failure can leave the form open without a visible
error, so verify the ticket list before retrying.

With a stub backend, compare a blank description across platforms, switch
from a ride issue to an account issue on mobile and verify the trip is
omitted. Check signed-out web contact links without following them. Load a
waiting ticket, then a resolved one, and verify the reply field disappears.
Fail the first read and verify neither a status nor a reply field shows.
