# TG-13 item 9 — Delivery proof in rider history

## Plan

Start at `f2cdfe01`. [R9-05](../../qa/bugs-rondas.md#r9-05--en-un-envío-la-app-le-habla-al-remitente-como-si-viajara-y-no-muestra-la-entrega) calls for proof of delivery in the ride detail. The [existing unit tests](../../../apps/client/src/lib/__tests__/deliveryProof.test.ts) check row formatting and the [preflight guide](../../qa/tg43-rider-preflight.md) keeps a device check open. This pass checks the link between the ride selected in history, the service response and the rendered proof.

1. Open the rider's detail screen with a synthetic completed shipment. Check the ride ID used by the delivery read and the displayed recipient, confirmation time and labeled photo. Check that controls for a delivery in progress stay hidden.
2. Exercise partial evidence, missing details and a failed read. Ensure the route stays readable. Reopen after a failed read and check that proof can appear.
3. Compare completed passenger and canceled cargo rides. Neither should claim a package was handed over. Use fictional fixtures and local responses only.
4. Run the tests against deliberately regressed code in an isolated copy. Run focused and full client tests, types, lint, i18n and the PR gate. Record any distinct application defect separately with a reproduction.

The detail route and its imports classify as access, dispatch and money. The proposed test and this plan classify outside those areas. No runtime changes, live calls, storage, account operations, active trip, fare, booking, rating, driver recovery or device retest are in scope.
