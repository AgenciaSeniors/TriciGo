# Trusted contacts

Both apps and the web use `trustedContactService` on `trusted_contacts` (00034).
The list is per account and phone numbers are unique within it. There is a
five-contact limit (00209). The clients validate and normalize phone numbers with
`contactPhone.ts`. The service tolerates an unavailable email column (00497).
No feature flag controls the contact list.

- Mobile add sheets default `auto_share` to true and `is_emergency` to false.
  The web adds with automatic sharing enabled. Both apps let users toggle
  automatic sharing in the list. The web also allows changing the emergency flag.
- The ride acceptance and completion notifications select automatic contacts of
  the customer, not the driver. For those trip updates the email channel takes
  precedence when configured (00497, with delivery copy changes in 00704).
- `broadcast-emergency` selects contacts with either flag for SOS messaging.
  Turning off automatic sharing alone can therefore leave a contact on the SOS
  list. The trusted contacts table also holds migrated emergency contacts (00742).

Check with fixtures for both roles. Test invalid and duplicate numbers, the
fifth and sixth contacts, canceling deletion and each flag combination. Stub
notification delivery. A successful save does not verify receipt.
