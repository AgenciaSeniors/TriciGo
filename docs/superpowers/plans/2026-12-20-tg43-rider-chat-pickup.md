# TG-43 · R8-08 · Rider chat across pickup

## Plan

Keep the rider chat mounted. In each supported language, check all three
pickup replies and the thank-you reply before pickup. Advance the active
trip through pickup, destination and completion. The pickup replies must
disappear without a remount. The thank-you reply remains available until
the chat closes. Also open a different trip's chat from a notification
with an unrelated trip still in the store. Resolve the requested trip
as in progress and check the visible buttons.

Use an offline synthetic session. Do not press replies or send messages.
The existing TG-158 test covers pressing a translated reply. Do not change
the chat, the message queue, any service or a device verification status.

## Negative control

Before #1269, the rider route passed only the role to the reply selector.
Reproduce the old call shape in the test harness only. Verify that pickup
replies wrongly survive the transition, remove that override and repeat
against the unmodified code. Do not attribute the historical failure to
current master.

## Results

At `a5a574e7` the chat called `getQuickRepliesForRole('rider')`.
To check sensitivity, a temporary Vitest override forwarded only the role
to today's selector. The six new tests all failed on the visible
`five_more_min` button. The override was removed before committing.

With the actual code at `757db753`, 34 tests passed across five suites.
The two new paths passed in Spanish, English and Portuguese. The second
path uses the real ride lookup against a simulated REST response. It
checks the requested trip ID and the result after resolution. The test
does not cover the interval while the status is unknown.

```sh
pnpm --filter @tricigo/client exec vitest run --no-cache --maxWorkers=1 riderPickupReplies chatQuickReplies chatDelivery useRideChatStatus qaRound8Ui
```

## Device retest

On a device or emulator with a synthetic trip, open chat at pickup. In
Spanish, look for “5 minutos más”, “Ya salgo”, “Espera un momento” and
“¡Gracias!”. Start the trip without leaving chat. Only “¡Gracias!” should
remain through arrival at the destination. Complete the trip and check
that the reply bar disappears. Repeat with an in-progress trip reached
from a notification when the app has a different active trip cached.
Wait for the requested trip to load. Observe the buttons without sending
a reply. Record the build, device, language and results before updating
the round A log.
