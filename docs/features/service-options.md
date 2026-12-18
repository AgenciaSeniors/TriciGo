# Choosing a passenger vehicle

The client home and web booking page build a fare estimate for the
selected route. The service slugs are `triciclo_basico`, `moto_standard`,
`auto_standard` and `auto_confort`. The separate [sports motorcycle
card](moto-deportiva.md) depends on availability. Parcel delivery has
[its own vehicle choices](delivery.md).

The client uses rider.service_type labels. The web uses web.book labels
for the four regular choices. For example, the English app says Car
where the English website says Auto. Match slugs when comparing them.
There is no shared switch for the four regular cards in this flow.
Driver eligibility is a separate server rule. In particular, the
Confort request is restricted to eligible vehicles by the dispatch
rules and `_vehicle_types_for_service` (00669).

The public pages at /auto, /moto and /triciclo use ServiceLanding.
The comparison at /uber-cuba has its own layout. Their booking links
lead to /book without a service parameter. Confirm the selected card
and estimate in the booking flow. The public page neither reserves a
vehicle nor establishes a price.
