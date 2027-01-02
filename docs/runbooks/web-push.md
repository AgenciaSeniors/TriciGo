# Browser notices (Web Push)

Somebody who uses tricigo.com can get the notices of the apps in the browser: **Configuración → Avisos en este navegador**. `send-push` writes to the browsers next to the phones, with the same people, text, categories and preferences. It is off until the project has its VAPID keys: the site then shows nothing about it.

| Piece | Where |
|---|---|
| Table, the three functions of the site and the one of the worker | `00878_web_push_subscriptions.sql` |
| Signature, encryption, sending | `supabase/functions/_shared/web-push.ts`, called by `send-push` |
| Switch and states | `apps/web/src/components/WebPushGroup.tsx`, `src/lib/webPush.ts` |
| Worker | `apps/web/public/push-sw.js` |

## Turn it on

In this order. Nothing is visible to anybody until the last step.

1. Apply `00878`.
2. Deploy `send-push` (`verify_jwt = false`). It now has one more file, `_shared/web-push.ts`.
3. Merge: the site is deployed with the switch hidden.
4. Load the keys, from your own computer. They go from a file to Supabase and are never on a screen or in a chat:

   ```sh
   node scripts/web-push/generate-vapid-keys.mjs ~/vapid.env
   cd "$(mktemp -d)"    # outside the repository: the CLI reads its config.toml
   npx supabase@2.122.0 secrets set --env-file ~/vapid.env --project-ref lqaufszburqvlslpcuac
   rm ~/vapid.env
   ```

   That is `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. `VAPID_SUBJECT` is optional: the address a push service would write to about a problem, `mailto:soporte@tricigo.com` when it is missing.
5. Check that the site will offer it. It answers the public key, or `null` when the keys are missing or are not a pair:

   ```sh
   curl -s https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push
   ```

**Turn it off:** `npx supabase@2.122.0 secrets unset VAPID_PRIVATE_KEY --project-ref lqaufszburqvlslpcuac`. Nothing else is sent and the switch goes away. With the same pair loaded again, the browsers that were on get notices again.

**New keys** leave every browser without notices: each address is tied to the key it was made with. Settings then shows the switch off and the person turns it on again. Do it only if the private key leaked, and then empty the table: `DELETE FROM web_push_subscriptions WHERE true`.

## Rules

- **The permission is asked only after a press of that switch.** Nothing in the site asks for it on its own.
- **A subscription is of one sign-in on one browser.** `session_id` references `auth.sessions` with `ON DELETE CASCADE`, so signing out, from any page or device, blocking an account and a new password delete it with no code of ours. The site also makes the browser give up its address when the open session is another one (`useWebPushOwner`, in `providers.tsx`), for a session that ended without the server knowing.
- **The worker asks before it shows a notice.** One that had already left can arrive after a sign-out on another device. `is_web_push_current` answers yes to the id of a subscription that still exists; without that yes in 6 seconds the notice is «Abre TriciGo para ver tus avisos.», with no text and no page of the person. It has to show something: a browser takes the permission away from a site that does not.
- **Turning off names its address.** A request that arrives late takes nothing from a tab that turned them on again.
- **The address and the keys are personal data.** No client reads the table, they travel in the body of a request and never in its URL, and no log has them. The message of a failed `fetch` in Deno has the address: only `err.name` is logged.
- **The server writes only to the push services of Chrome, Firefox, Safari and Edge.** The rule is in `_web_push_ok` and in `isPushServiceUrl`; `supabase/tests/00878/endpoints.psv` has the cases of both.
- **The phones come first.** `sendToBrowsers` never rejects and nobody waits for it; the answer of `send-push` counts phones only.
- Not sent to browsers: ride offers and «Conéctate», which only the driver app answers.
- A push that a press opens goes to the page of its row in the inbox (`noticePath` = `notificationHref`).

## When somebody says they do not arrive

1. The logs of `send-push`: `[web-push] summary: sent=1 failed=0 gone=0`. No such line: that person has no browser, or opted out of the category.
   - `errors=403`: the keys do not match the ones that browser subscribed with.
   - `gone=1`: the browser no longer exists for its push service, and was forgotten.
   - `VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not a valid pair`: load both again.
2. Does the server have a browser of that person?

   ```sql
   SELECT user_id, created_at, split_part(endpoint, '/', 3) AS push_service FROM web_push_subscriptions WHERE user_id = '<id>';
   ```
3. In the browser: the site permission, and the notifications of the browser in the system (macOS and Windows have their own switch, and «do not disturb» hides them).
4. iPhone and iPad: only from the icon on the home screen, with iOS 16.4 or later. That site has its own session: the person signs in again there.

**Every notice says «Abre TriciGo para ver tus avisos.»:** the worker gets no yes. In the logs of the API, look for `/rest/v1/rpc/is_web_push_current`. No call: a slow or cut connection, or a page that registered the worker without `NEXT_PUBLIC_SUPABASE_URL`. A 401: the publishable key changed after that browser turned them on, and turning them off and on gives the worker the new one. A 404 or 42501: 00878 is not as the repository has it.

What the browser does not promise: a computer gets a notice only while the browser is running, and a notice about a ride is dropped after 15 minutes without a connection (24 hours for the rest). All of them are in the inbox.
