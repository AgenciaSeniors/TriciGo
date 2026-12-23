# Checking a ride promotion

The passenger app opens the booking form from `/promo/[code]`. Web
forwards the code to `/book`. Sign-in can intervene. Both forms also
allow manual entry. A code in the field is only a candidate. Validation
needs a fare for the selected service. Changing the route can invalidate
an in-flight result, so check the discount against the latest quote.

## Automatic and manual offers

A signup campaign can link to a promotion (00665). The apps use
`signupPromoAction` to decide when to validate it. A passenger ride
paid by the customer can qualify. Deliveries and company-paid rides
are excluded from this signup path. A manually selected promotion
takes precedence when the ride is created.

The database checks the promotion again on ride insertion (00631,
00665). Eligibility can depend on activation, dates, first ride,
available uses, confirmed phone (00658) and a grant for that user
(00674). Migration 00684 logs validation attempts. A validation alone
does not establish that the ride used the discount. The booking field
has no dedicated feature flag.

For a local check, change service during validation and return the old
quote last. Check the new total, a manual code over a signup offer,
a delivery and a company-paid ride. Use synthetic estimates and codes.
