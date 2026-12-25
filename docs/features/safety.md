# Safety resources in Profile

The safety center is available without a dedicated feature switch.
Profile links to `/profile/safety` in both apps and on the web. The
three direct phone links open a handler for 106 (police), 104
(ambulance) and 105 (fire). They do not trigger a TriciGo SOS. The
separate [SOS flow](sos.md) has different entry points by role.

| Surface | Contacts and sharing | Nonurgent report |
| --- | --- | --- |
| Passenger app | Contact count on focus, link to contacts, sharing for active rides | Opens help with the safety ticket preset |
| Driver app | Contacts are a separate Profile menu entry | Opens help, where the driver can create a ticket |
| Signed-in web | Shows contacts, a retry on contact read failure and active ride sharing | Opens support with the ride issue category and a valid selected ride ID when available |

With multiple rides, check the selection before sharing a link. The
support form separately checks that the linked ride belongs to the
account. See [ride sharing](ride-sharing.md) and [trusted contacts](trusted-contacts.md)
for the token and contact rules. Sharing a link does not request help.

## Report history

`incidentService.getMyIncidents` filters by reporter and orders by
creation time, newest first. Each center displays at most five entries.
Support tickets have their own history. In both apps
`useIncidentHistory` shows a failed read with a retry button. The web
still falls back to an empty list, so there a missing row
alone cannot establish whether an incident was recorded.

In both apps an open report, or one being looked into, is in bold with the
main text colour, a resolved one is green and a dismissed one is quiet.
Orange is for the main button of a page.

Use synthetic data to check a missing session, zero and multiple trips,
a failed contact read and six incident rows. Inspect link destinations
without placing calls, filing reports or sharing real links.
