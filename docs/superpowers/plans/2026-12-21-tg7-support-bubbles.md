# TG-7 · Incoming ticket replies

## Scope

The shared ticket palette duplicates twelve color literals. The two ticket
detail screens already use the Cuban paper and ink families for their theme,
but incoming messages still apply their own body color and neutral surface.
Use the shared second elevation and ink for ordinary replies. Follow TG-103 and brand.guidelines.forbiddenColors. Keep support
distinct by using Go Orange tints for its fill and label, with one palette per theme.
Check the support label and body against the fill in both modes.

Only the pure palette in `packages/ui/src/ticketBubble.ts` changes at runtime.
Keep its signature and allocation behavior. No outgoing messages, route edits,
support actions, keyboard, header, theme definitions, native or API changes.
The ticket routes use the support service and auth stores, which stay untouched.
The existing client unit suite covers this shared helper. Both apps' screen
suites exercise the two consumers with an in-memory backend.

## Acceptance and risks

- In light and dark modes the body uses the current primary ink, an ordinary
  message sits on elevated paper, and the support label remains recognizable.
- Avoid reintroducing TG-150 when changing themes. Retain at least 7:1 body
  and 4.5:1 label contrast, and keep support distinct from other messages.
- Compare the shapes at 360 dp in both themes. Browser color samples
  illustrate the palette only. Verify real phones and larger text separately.

## Verification commands for the reviewer

From the repository root with workspace dependencies available:

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 ticketBubble supportTickets.screen)
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 supportTickets.screen)
node_modules/.bin/tsc -p packages/ui --noEmit
node scripts/review-areas.mjs --base origin/master
```

## Visual comparison

Each column is 360 CSS pixels. The top row uses Montserrat and the bottom
row Inter. The offline Chromium samples use synthetic incoming messages,
the actual palette helper, 20 px gutters, an 80% bubble width limit and
14/12 px body and label text. The text was also tested at twice that size.

| Text | Baseline | Token colors |
| --- | --- | --- |
| 100% | [Before](../../qa/tg7-bubbles/before.png) | [After](../../qa/tg7-bubbles/after.png) |
| 200% | [Before](../../qa/tg7-bubbles/before-2x.png) | [After](../../qa/tg7-bubbles/after-2x.png) |

The minimum contrast measured from computed colors changed from 10.13:1 to
14.10:1 for the body and from 6.38:1 to 8.32:1 for the visible support label.
The warm tints follow the brand scale. Both text sizes fit without horizontal
overflow. These images isolate colors and wrapping. The screen suites check
the rendered support reply in each app. Native font scaling and device
rendering still need a phone check.
