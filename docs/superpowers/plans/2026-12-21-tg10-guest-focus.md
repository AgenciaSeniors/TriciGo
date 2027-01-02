# TG-10 · Keep the passenger controls above the mobile request bar

## Reproduction

The booking button is fixed to the viewport up to 768 CSS pixels. Tabbing can
bring a control into the viewport but leave it behind this bar. In local
Chromium at 360 × 800, the guest choice spans y=732–784 while the bar starts
at 725. With enlarged text at 320 × 568 the name field can be hidden instead.
This also happens with the forced-color outline from #1905 and header and
scroll changes from #1908 and #1916. An outline cannot help if it is covered.

## Scope and checks

Keep the browser's normal keyboard focus behavior. Give the passenger
buttons and inputs scroll clearance for the top navigation, the fixed action
and the outline. Limit it to mobile booking. Do not change booking logic,
field values, guest eligibility, logging, focus order or the request button.

Use the mounted form in a focused test. Check actual positions with a local
browser using synthetic trip data and intercepted requests. Starting above
the form, Tab to the second option, press Space, Tab through both fields and
reverse with Shift+Tab. Include enlarged text, forced colors, reduced motion
and a wide desktop control. Confirm focus and the hit target at each step.

## Results on 21 December 2026

The mounted screen test failed without scroll clearance. With the mobile
rules it passed along with the four existing choice tests. The DOM test
checks the stylesheet and the four controls. It cannot perform layout.

In Chrome 159.0.8154.108 on macOS the same integrated keyboard sequence
at 360 × 800 produced these screenshots. The guest button moved from
y=732–784 to y=556–608. The request bar starts at y=725.

| Before | After |
| --- | --- |
| ![Focus behind the request action](../../qa/tg10-web-booking/tg10-focus-before.png) | ![Focus visible above the action](../../qa/tg10-web-booking/tg10-focus-after.png) |

Use a local fixture with guest rides enabled, an estimated cash fare,
a stubbed map, a synthetic passenger and intercepted navigation and requests.
Tab from the page start to the guest option. Record its position before
and after Space, then Tab to name and phone. Tab to the request action and
press Space with empty fields. With the warning visible, Shift+Tab back
through phone, name and guest, then Tab forward through both fields again.
Compare all nine rectangles with the header, visible viewport and bar,
allowing 4px for the outline. Hit-test the center against the bar.

- On master 757db753 plus this CSS, all 36 vertical checks passed at
  360 × 800 (100%) and 320 × 568 (200% root font), each in normal motion
  with default colors and reduced motion with forced colors.
- Repeated those 36 checks with the TG-10 candidates (#1905, #1910, #1920,
  #1972, #2000 and the tracking wording) plus the header and scroll CSS
  from #1908 and #1916. All passed. Equal top margins for the options and
  fields had left the phone behind the warning at 200%. Smooth scrolling
  could also leave the name field hidden. Keep the override scoped to
  visible focus inside this form at the fixed bar breakpoint.
- The same integrated page passed another 36 vertical checks with forced
  colors and reduced motion at 320 × 568 (100%), 375 × 667 (150%),
  390 × 844 (200%) and 768 × 1024 (100%). The desktop control at
  1366 × 850 passed eight field positions, forward and back.
- No external requests or ride creations. This is Chrome emulation with
  local components. At 200% the page can be wider than the visual viewport,
  clipping text horizontally. These checks cover vertical occlusion only.
  Native screen readers and a physical keyboard on a phone remain untested.
