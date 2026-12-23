# TG-14 · Nothing on the site covers what has the focus

One change for TG-394, TG-413, TG-421, TG-424, TG-435, TG-448 and the 404, share and
blog pagination drafts of TG-14 and TG-17. It replaces the per-page corrections in #1898,
#1908, #1916, #1924, #1939, #1973, #1989, #1994 and #1998.

## What happens on master

Measured in Chromium 159 over the production build, 21 pages, Tab and Shift+Tab, windows of
320x568, 360x800, 768x1024 and 1366x850, with text at 16, 24 and 32 px:

| | Focus stops | Covered although they fit | Do not fit in what is left |
|---|---|---|---|
| Cookie notice answered | 18,843 | 2,197 | 142 |
| Cookie notice open (two sizes) | 7,024 | 1,625 | 1,652 |

The header is sticky and its height is not a number: 69 px at 16 px text, 135 px at 24 px on a
phone, 222 px at 32 px, 618 px with the phone menu open, and 36 px more while offline.
`scroll-padding-top` was a fixed 80px, and pages added their own number on top of it: 5rem on the
legal pages, `min(6rem, 35vh)` on Contact, 6px on the footer links. So the same anchor lands 91 to
147 px below the header on /terms and under it on `/#conductores` with enlarged text. The cookie
notice covers the bottom edge and no page knew about it. With 32 px text on a phone it is as tall
as the window.

There is a third effect: to the browser the header's own controls are under the scroll padding, so
focusing one of them scrolls the page half a screen (900 to 469 px at 1366).

## Design

- `lib/coveredEdges.ts` measures what covers the top and the bottom edge with a ResizeObserver and
  writes `--covered-top` and `--covered-bottom` on `<html>`. `components/SiteTop.tsx` wraps the
  offline warning and the header, and is the only thing that covers the top.
- `globals.css` turns both into the `scroll-padding` of every page, plus 8px for the focus outline.
  Anchors, Tab, Shift+Tab, `scrollIntoView` and screen readers all go through it. The header's own
  controls get the same amount as a negative `scroll-margin`.
- When a covered edge changes (the font loads, the session adds a button, the connection drops), the
  focused control is shown again if it was in view, and an anchor the page still rests on is aligned
  again. Both without animation.
- `hooks/useFloatingNotice.ts`: the cookie notice floats while at least a third of the window is left
  between the header and it. Otherwise it is the last thing in the page. It also goes there when the
  keyboard reaches a control that does not fit above it, until it is answered.
- Smooth scrolling only without `prefers-reduced-motion`.
- The per-page margins are deleted, and `coveredEdges.test.tsx` fails if one comes back.

## Not chosen

- A margin on every focusable element: it also acts inside every box that scrolls on its own.
- A taller fixed number: it leaves a hole on every anchor at the default text size.
- A notice at the top of the page when it does not fit: it would push the page down after it has
  been painted, and Safari would lose the anchor.

## Out of this change

- `web-header.tsx` is a file of the access area. The phone menu stays open when the focus leaves it,
  and with enlarged text it fills the window. Closing it goes in its own pull request.
- `/book`, `/track`, `/rides`, `/profile` and `/support` inherit the padding without any change.

## Tests

- `apps/web/src/__tests__/coveredEdges.test.tsx`, `cookieConsent.screen.test.tsx`: the rules, with
  given heights.
- `scripts/qa/web-focus.spec.mjs`: every public page in Chromium, both directions, three widths, 100 %
  and 200 % text, notice answered and open, reduced motion, forced colours, anchors and no connection.
